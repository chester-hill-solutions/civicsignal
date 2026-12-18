#!/usr/bin/env bun
/**
 * Repeatable operator seed for the hosted public pre-alpha policy workspace.
 *
 * Adds realistic monitored policy files to the EXISTING cosmetics-regulation-pilot
 * workspace using only the real app tables:
 *   policy_file, policy_file_setup, policy_file_criteria_revision,
 *   policy_file_criteria_head, and policy_file_gazette_watch.
 *
 * No notes, briefs, shares, evidence, structural links, source events, or feed
 * observations are fabricated. Source content comes from the live hosted feeds.
 *
 * Safety:
 *   - default mode is read-only dry-run
 *   - --apply records a protected D1 Time Travel bookmark outside the repo first
 *   - rows use stable IDs and INSERT ... ON CONFLICT DO NOTHING
 *   - existing files, edits, briefs, and shares are never updated or deleted
 *   - target account and app-auth D1 are explicit public pre-alpha constants
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  eligiblePolicyCriteriaGazetteLanguages,
  policyCriteriaJson,
  policyCriteriaSchema,
  type PolicyCriteria,
} from '../src/web/policy-criteria';
import { readyPolicySetupDraftSchema, type PolicySetupDraft } from '../src/web/policy-setup';

export const PREALPHA_ACCOUNT_ID = 'ad5ec479b9a421faa2ed06c3d1c2b23a';
export const PREALPHA_APP_AUTH_DB_ID = '64bb6d62-550c-476d-a9d8-001ff806b8e0';
export const SEED_WORKSPACE_ID = 'cosmetics-regulation-pilot';
export const SEED_WORKSPACE_NAME = 'Cosmetics policy pilot';
export const SEED_REASON = 'Pre-alpha operator seed for the existing pilot workspace with bilingual monitoring criteria.';
export const DEFAULT_BACKUP_ROOT = join(homedir(), '.local/share/civicsignal-hosted-backups');

export type SeedFile = {
  slug: string;
  id: string;
  title: string;
  question: string;
  termEn: string;
  termFr: string;
  exclusionsEn: string[];
  exclusionsFr: string[];
};

/** Chosen against real hosted committees, Hansard, Gazette (92-day window) and 45-1 bills. */
export const SEED_FILES: readonly SeedFile[] = [
  {
    slug: 'housing-supply-affordability',
    id: '381fe60e-0c50-4f3d-9be1-646c1a999c31',
    title: 'Housing supply and affordability',
    question: 'How are federal housing supply and affordability measures developing, and what gaps remain?',
    termEn: 'housing',
    termFr: 'logement',
    exclusionsEn: ['warehousing'],
    exclusionsFr: [],
  },
  {
    slug: 'pharmacare-drug-coverage',
    id: 'a85de5af-e09b-450f-a12a-35e95ea7a185',
    title: 'Pharmacare and prescription drug coverage',
    question: 'What federal action is proposed to expand prescription drug coverage, and what fiscal or governance conditions apply?',
    termEn: 'pharmacare',
    termFr: 'assurance-médicaments',
    exclusionsEn: ['veterinary'],
    exclusionsFr: ['vétérinaire'],
  },
  {
    slug: 'dental-care-public-coverage',
    id: 'faf28189-ea09-4ee8-b1c5-d186cf5c75ea',
    title: 'Dental care and public coverage',
    question: 'How is federal dental care coverage being implemented, and what access or funding issues are reported?',
    termEn: 'dental care',
    termFr: 'soins dentaires',
    exclusionsEn: [],
    exclusionsFr: [],
  },
  {
    slug: 'foreign-interference-democratic-institutions',
    id: '58708882-2a78-4983-b16d-2b9c4e2ccce0',
    title: 'Foreign interference and democratic institutions',
    question: 'What measures are being considered to counter foreign interference and protect Canadian democratic institutions?',
    termEn: 'foreign interference',
    termFr: 'ingérence étrangère',
    exclusionsEn: [],
    exclusionsFr: [],
  },
  {
    slug: 'employment-insurance-workforce-supports',
    id: 'a5672110-640b-4153-b228-2a5c3b1bc3e1',
    title: 'Employment insurance and workforce supports',
    question: 'How are employment insurance rules and workforce supports changing, and who is affected?',
    termEn: 'employment insurance',
    termFr: 'assurance-emploi',
    exclusionsEn: [],
    exclusionsFr: [],
  },
  {
    slug: 'critical-minerals-strategic-supply-chains',
    id: '34261579-823a-4813-ba18-6cd0a0d68a33',
    title: 'Critical minerals and strategic supply chains',
    question: 'How is federal policy supporting critical mineral development and resilient supply chains?',
    termEn: 'critical minerals',
    termFr: 'minéraux critiques',
    exclusionsEn: [],
    exclusionsFr: [],
  },
];

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const REQUIRED_TABLES = [
  'workspace', 'workspace_member', 'workspace_role', 'user',
  'policy_file', 'policy_file_setup', 'policy_file_criteria_revision',
  'policy_file_criteria_head', 'policy_file_gazette_watch',
] as const;
const PRESERVATION_TABLES = [
  'policy_file_note', 'policy_file_evidence', 'policy_file_saved_brief', 'policy_file_share',
  'policy_file_structural_link', 'policy_file_event', 'policy_file_feed_flag',
  'policy_file_feed_dismissal', 'policy_file_review_state',
] as const;

export function criteriaFor(file: SeedFile): PolicyCriteria {
  return policyCriteriaSchema.parse({
    question: file.question,
    termEn: file.termEn,
    termFr: file.termFr,
    exclusionsEn: file.exclusionsEn,
    exclusionsFr: file.exclusionsFr,
  });
}

export function draftFor(file: SeedFile): PolicySetupDraft {
  return readyPolicySetupDraftSchema.parse({
    title: file.title,
    question: file.question,
    termEn: file.termEn,
    termFr: file.termFr,
    exclusionsEn: file.exclusionsEn,
    exclusionsFr: file.exclusionsFr,
  });
}

export function revisionIdFor(file: SeedFile): string {
  return 'prealpha-seed:' + file.id + ':criteria:v1';
}

export function operationIdFor(file: SeedFile): string {
  return 'prealpha-seed:' + file.id + ':setup:v1';
}

export function confirmationTokenFor(file: SeedFile): string {
  return 'prealpha-seed:' + file.id + ':confirmation:v1';
}

export function deterministicUuid(name: string): string {
  const bytes = createHash('sha256').update(name).digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function validateSeedFiles(files: readonly SeedFile[] = SEED_FILES): SeedFile[] {
  const ids = new Set<string>();
  const slugs = new Set<string>();
  const titles = new Set<string>();
  for (const file of files) {
    if (!UUID_PATTERN.test(file.id)) throw new Error('Seed file id is not a stable UUID: ' + file.id);
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(file.slug)) throw new Error('Seed slug is invalid: ' + file.slug);
    if (ids.has(file.id)) throw new Error('Duplicate seed file id: ' + file.id);
    if (slugs.has(file.slug)) throw new Error('Duplicate seed slug: ' + file.slug);
    if (titles.has(file.title)) throw new Error('Duplicate seed file title: ' + file.title);
    ids.add(file.id);
    slugs.add(file.slug);
    titles.add(file.title);
    const draft = draftFor(file);
    const criteria = criteriaFor(file);
    if (!draft.termEn && !draft.termFr) throw new Error('Seed file needs at least one watch term: ' + file.title);
    if (!criteria.termEn || !criteria.termFr) throw new Error('Seed file needs bilingual watch terms: ' + file.title);
    if (!criteria.exclusionsEn.every(value => Boolean(value.trim()))
      || !criteria.exclusionsFr.every(value => Boolean(value.trim()))) {
      throw new Error('Seed file has a blank exclusion: ' + file.title);
    }
  }
  if (files.length < 4 || files.length > 6) throw new Error('Expected 4 to 6 seed policy files.');
  return [...files];
}

export function sqlString(value: string): string {
  return "'" + value.replaceAll("'", "''") + "'";
}

export type SeedPreflight = {
  workspace: { id: string; name: string } | null;
  ownerUserId: string | null;
  existingFiles: Array<{ id: string; title: string; createdBy: string | null; createdAt: number }>;
  existingSetups: Array<{ id: string; confirmedAt: number | null; version: number; createdLocales: string }>;
  existingHeads: Array<{ fileId: string; currentRevisionId: string; version: number }>;
  existingRevisions: Array<{ fileId: string; revisionId: string; sequence: number; origin: string; criteriaJson: string }>;
  existingWatches: Array<{ fileId: string; language: string; term: string; version: string; criteriaRevisionId: string | null }>;
  activeCredential: { status: string; version: number; displayPrefix: string } | null;
  contentCounts: Record<string, number>;
  tables: string[];
};

export type SeedPlan = {
  workspace: { id: string; name: string } | null;
  ownerUserId: string | null;
  newFiles: SeedFile[];
  skipped: Array<{ id: string; title: string; status: 'already-seeded' | 'existing-modified' }>;
  errors: string[];
};

export function planSeed(preflight: SeedPreflight, files: readonly SeedFile[]): SeedPlan {
  const errors: string[] = [];
  const skipped: SeedPlan['skipped'] = [];
  const newFiles: SeedFile[] = [];
  if (!preflight.workspace) {
    return { workspace: null, ownerUserId: preflight.ownerUserId, newFiles, skipped,
      errors: ['Workspace not found: ' + SEED_WORKSPACE_ID] };
  }
  if (preflight.workspace.name !== SEED_WORKSPACE_NAME) {
    errors.push('Workspace name mismatch for ' + SEED_WORKSPACE_ID + ': ' + preflight.workspace.name);
  }
  if (!preflight.ownerUserId) errors.push('No workspace owner/admin actor found for ' + SEED_WORKSPACE_ID);
  for (const file of files) {
    const existing = preflight.existingFiles.find(row => row.id === file.id);
    const setup = preflight.existingSetups.find(row => row.id === file.id);
    const head = preflight.existingHeads.find(row => row.fileId === file.id);
    const revisions = preflight.existingRevisions.filter(row => row.fileId === file.id);
    const watches = preflight.existingWatches.filter(row => row.fileId === file.id);
    if (!existing) {
      if (setup) errors.push('Orphan setup row exists for new seed file ' + file.id);
      if (head || revisions.length) errors.push('Orphan criteria rows exist for new seed file ' + file.id);
      if (watches.length) errors.push('Orphan Gazette watch rows exist for new seed file ' + file.id);
      newFiles.push(file);
      continue;
    }
    if (existing.title !== file.title) {
      errors.push('Seed id collision for ' + file.id + ': existing title ' + JSON.stringify(existing.title)
        + ' differs from ' + JSON.stringify(file.title));
      continue;
    }
    if (!head) {
      errors.push('Existing file ' + file.id + ' matches seed title but has no criteria head; manual review required.');
      continue;
    }
    if (head.currentRevisionId === revisionIdFor(file)) {
      if (!setup) errors.push('Existing seeded file ' + file.id + ' is missing its confirmed setup row.');
      if (!revisions.some(row => row.revisionId === revisionIdFor(file))) {
        errors.push('Existing seeded file ' + file.id + ' is missing its criteria revision row.');
      }
      const expectedWatches = eligiblePolicyCriteriaGazetteLanguages(criteriaFor(file)).sort();
      const actualWatches = watches.map(row => row.language).sort();
      if (expectedWatches.join(',') !== actualWatches.join(',')) {
        errors.push('Existing seeded file ' + file.id + ' has unexpected Gazette lanes.');
      }
      skipped.push({ id: file.id, title: file.title, status: 'already-seeded' });
    } else {
      skipped.push({ id: file.id, title: file.title, status: 'existing-modified' });
    }
  }
  return { workspace: preflight.workspace, ownerUserId: preflight.ownerUserId, newFiles, skipped, errors };
}

export function buildSeedSql(files: readonly SeedFile[], options: { ownerUserId: string; now: number }): string {
  const statements: string[] = [];
  for (const file of files) {
    const draft = draftFor(file);
    const criteria = criteriaFor(file);
    const draftJson = JSON.stringify(draft);
    const criteriaJson = policyCriteriaJson(criteria);
    const revisionId = revisionIdFor(file);
    const operationId = operationIdFor(file);
    const confirmationToken = confirmationTokenFor(file);
    const eligible = eligiblePolicyCriteriaGazetteLanguages(criteria);
    const workspace = sqlString(SEED_WORKSPACE_ID);
    const owner = sqlString(options.ownerUserId);
    const now = Math.trunc(options.now);
    statements.push(
      `INSERT INTO policy_file (workspace_id, id, title, created_by, created_at)\n`
      + `VALUES (${workspace}, ${sqlString(file.id)}, ${sqlString(file.title)}, ${owner}, ${now})\n`
      + 'ON CONFLICT(workspace_id, id) DO NOTHING;',
    );
    statements.push(
      `INSERT INTO policy_file_setup (workspace_id, id, created_by, draft_json, version, updated_at, confirmed_at, confirmation_token, created_locales)\n`
      + `VALUES (${workspace}, ${sqlString(file.id)}, ${owner}, ${sqlString(draftJson)}, 1, ${now}, ${now}, `
      + `${sqlString(confirmationToken)}, ${sqlString(JSON.stringify(eligible))})\n`
      + 'ON CONFLICT(workspace_id, id) DO NOTHING;',
    );
    statements.push(
      `INSERT INTO policy_file_criteria_revision (workspace_id, file_id, revision_id, sequence, previous_revision_id, criteria_json, origin, actor_user_id, created_at, reason, operation_id)\n`
      + `VALUES (${workspace}, ${sqlString(file.id)}, ${sqlString(revisionId)}, 1, NULL, ${sqlString(criteriaJson)}, `
      + `'setup', ${owner}, ${now}, ${sqlString(SEED_REASON)}, ${sqlString(operationId)})\n`
      + 'ON CONFLICT DO NOTHING;',
    );
    statements.push(
      `INSERT INTO policy_file_criteria_head (workspace_id, file_id, current_revision_id, version)\n`
      + `VALUES (${workspace}, ${sqlString(file.id)}, ${sqlString(revisionId)}, 1)\n`
      + 'ON CONFLICT(workspace_id, file_id) DO NOTHING;',
    );
    for (const language of eligible) {
      const term = language === 'en' ? criteria.termEn : criteria.termFr;
      const version = deterministicUuid('civicsignal-prealpha-seed:gazette-watch-version:' + file.id + ':' + language);
      statements.push(
        `INSERT INTO policy_file_gazette_watch (workspace_id, file_id, language, term, version, criteria_revision_id)\n`
        + `VALUES (${workspace}, ${sqlString(file.id)}, ${sqlString(language)}, ${sqlString(term)}, `
        + `${sqlString(version)}, ${sqlString(revisionId)})\n`
        + 'ON CONFLICT(workspace_id, file_id, language) DO NOTHING;',
      );
    }
  }
  return statements.join('\n\n') + '\n';
}

export type SeedVerification = {
  ok: boolean;
  errors: string[];
  seeded: Array<{
    id: string; title: string; createdAt: number; criteriaJson: string;
    revisionId: string; headVersion: number; setupVersion: number;
    locales: string[]; gazetteWatches: Array<{ language: string; term: string; criteriaRevisionId: string | null }>;
  }>;
  rowCounts: Record<string, number>;
  preserved: { existingFiles: number; contentCounts: Record<string, number> };
};

export type SeedPostState = {
  allFiles: Array<{ id: string; title: string; createdBy: string | null; createdAt: number }>;
  setups: Array<{ id: string; confirmedAt: number | null; version: number; createdLocales: string; draftJson: string; createdBy: string | null }>;
  revisions: Array<{ fileId: string; revisionId: string; sequence: number; previousRevisionId: string | null; origin: string; actorUserId: string | null; criteriaJson: string; reason: string; operationId: string; createdAt: number }>;
  heads: Array<{ fileId: string; currentRevisionId: string; version: number }>;
  watches: Array<{ fileId: string; language: string; term: string; version: string; criteriaRevisionId: string | null }>;
  seededContentCounts: Record<string, number>;
  workspaceContentCounts: Record<string, number>;
};

function addError(errors: string[], condition: boolean, message: string) {
  if (condition) errors.push(message);
}

function parseJsonObject(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch { return null; }
}

function safeLocales(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((value): value is string => typeof value === 'string') : [];
  } catch { return []; }
}

type PostFileRow = SeedPostState['allFiles'][number];
type PostSetupRow = SeedPostState['setups'][number];
type PostRevisionRow = SeedPostState['revisions'][number];
type PostHeadRow = SeedPostState['heads'][number];

function verifyFileRow(file: SeedFile, row: PostFileRow | undefined, ownerUserId: string, errors: string[]): void {
  addError(errors, !row, 'Missing policy_file row for ' + file.id);
  addError(errors, row !== undefined && row.title !== file.title, 'Title mismatch for ' + file.id);
  addError(errors, row !== undefined && row.createdBy !== ownerUserId, 'created_by mismatch for ' + file.id);
}

function verifySetupRow(
  file: SeedFile, row: PostSetupRow | undefined, ownerUserId: string, errors: string[],
): void {
  const expectedCriteria = criteriaFor(file);
  const expectedLocales = eligiblePolicyCriteriaGazetteLanguages(expectedCriteria).sort();
  addError(errors, !row, 'Missing policy_file_setup row for ' + file.id);
  if (!row) return;
  addError(errors, row.confirmedAt === null, 'Setup row is unconfirmed for ' + file.id);
  addError(errors, row.createdBy !== ownerUserId, 'Setup created_by mismatch for ' + file.id);
  addError(errors, JSON.stringify(safeLocales(row.createdLocales).sort()) !== JSON.stringify(expectedLocales),
    'Setup created_locales mismatch for ' + file.id);
  const draft = parseJsonObject(row.draftJson);
  addError(errors, JSON.stringify(draft) !== JSON.stringify(draftFor(file)), 'Setup draft mismatch for ' + file.id);
}

function verifyRevisionRow(
  file: SeedFile, row: PostRevisionRow | undefined, ownerUserId: string, errors: string[],
): void {
  addError(errors, !row, 'Missing criteria revision row for ' + file.id);
  if (!row) return;
  addError(errors, row.sequence !== 1, 'Unexpected revision lineage for ' + file.id);
  addError(errors, row.previousRevisionId !== null, 'Unexpected revision lineage for ' + file.id);
  addError(errors, row.origin !== 'setup', 'Unexpected criteria origin for ' + file.id);
  addError(errors, row.actorUserId !== ownerUserId, 'Criteria actor mismatch for ' + file.id);
  addError(errors, row.criteriaJson !== policyCriteriaJson(criteriaFor(file)), 'Criteria JSON mismatch for ' + file.id);
  addError(errors, row.reason !== SEED_REASON, 'Criteria audit mismatch for ' + file.id);
  addError(errors, row.operationId !== operationIdFor(file), 'Criteria audit mismatch for ' + file.id);
}

function verifyHeadRow(file: SeedFile, row: PostHeadRow | undefined, errors: string[]): void {
  addError(errors, !row, 'Missing criteria head for ' + file.id);
  addError(errors, row !== undefined && row.currentRevisionId !== revisionIdFor(file), 'Criteria head mismatch for ' + file.id);
  addError(errors, row !== undefined && row.version !== 1, 'Criteria head mismatch for ' + file.id);
}

function verifyWatchRows(
  file: SeedFile, post: SeedPostState, errors: string[],
): Array<{ language: string; term: string; criteriaRevisionId: string | null }> {
  const criteria = criteriaFor(file);
  const expectedLanguages = eligiblePolicyCriteriaGazetteLanguages(criteria).sort();
  const revisionId = revisionIdFor(file);
  const rows = post.watches.filter(row => row.fileId === file.id).sort((a, b) => a.language.localeCompare(b.language));
  addError(errors, rows.map(row => row.language).join(',') !== expectedLanguages.join(','),
    'Gazette watch lanes mismatch for ' + file.id);
  for (const row of rows) {
    const expectedTerm = row.language === 'en' ? criteria.termEn : criteria.termFr;
    addError(errors, row.term !== expectedTerm, 'Gazette watch row mismatch for ' + file.id + ' ' + row.language);
    addError(errors, row.criteriaRevisionId !== revisionId, 'Gazette watch row mismatch for ' + file.id + ' ' + row.language);
    addError(errors, !UUID_PATTERN.test(row.version), 'Gazette watch version is not a UUID for ' + file.id + ' ' + row.language);
  }
  return rows.map(row => ({ language: row.language, term: row.term, criteriaRevisionId: row.criteriaRevisionId }));
}

function verifySeededFile(
  file: SeedFile, post: SeedPostState, ownerUserId: string, errors: string[],
): SeedVerification['seeded'][number] {
  const fileRow = post.allFiles.find(row => row.id === file.id);
  const setup = post.setups.find(row => row.id === file.id);
  const revision = post.revisions.find(row => row.fileId === file.id && row.revisionId === revisionIdFor(file));
  const head = post.heads.find(row => row.fileId === file.id);
  verifyFileRow(file, fileRow, ownerUserId, errors);
  verifySetupRow(file, setup, ownerUserId, errors);
  verifyRevisionRow(file, revision, ownerUserId, errors);
  verifyHeadRow(file, head, errors);
  const watches = verifyWatchRows(file, post, errors);
  for (const table of PRESERVATION_TABLES) {
    addError(errors, (post.seededContentCounts[table] ?? 0) !== 0,
      'Unexpected fabricated content in ' + table + ' for seeded file ' + file.id);
  }
  return {
    id: file.id,
    title: file.title,
    createdAt: fileRow?.createdAt ?? 0,
    criteriaJson: revision?.criteriaJson ?? '',
    revisionId: revisionIdFor(file),
    headVersion: head?.version ?? 0,
    setupVersion: setup?.version ?? 0,
    locales: setup ? safeLocales(setup.createdLocales) : [],
    gazetteWatches: watches,
  };
}

export function verifySeedState(
  post: SeedPostState, preflight: SeedPreflight, files: readonly SeedFile[], ownerUserId: string,
): SeedVerification {
  const errors: string[] = [];
  const seeded: SeedVerification['seeded'] = [];
  const ids = new Set(files.map(file => file.id));
  for (const prior of preflight.existingFiles) {
    if (ids.has(prior.id)) continue;
    const current = post.allFiles.find(row => row.id === prior.id);
    addError(errors, !current || current.title !== prior.title, 'Pre-existing file changed or missing: ' + prior.id);
  }
  for (const table of PRESERVATION_TABLES) {
    addError(errors, (preflight.contentCounts[table] ?? 0) !== (post.workspaceContentCounts[table] ?? 0),
      'Pre-existing content count changed for ' + table);
  }
  for (const file of files) seeded.push(verifySeededFile(file, post, ownerUserId, errors));
  return {
    ok: errors.length === 0,
    errors,
    seeded,
    rowCounts: {
      policy_file: post.allFiles.filter(row => ids.has(row.id)).length,
      policy_file_setup: post.setups.filter(row => ids.has(row.id)).length,
      policy_file_criteria_revision: post.revisions.filter(row => ids.has(row.fileId)).length,
      policy_file_criteria_head: post.heads.filter(row => ids.has(row.fileId)).length,
      policy_file_gazette_watch: post.watches.filter(row => ids.has(row.fileId)).length,
    },
    preserved: { existingFiles: preflight.existingFiles.length, contentCounts: post.workspaceContentCounts },
  };
}

export function writeProtectedBackup(root: string, input: {
  bookmark: string; accountId: string; databaseId: string; observedAt: string;
  inventory: unknown; sql: string;
}): { directory: string; bookmarkFile: string; inventoryFile: string; sqlFile: string } {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const stamp = input.observedAt.replace(/[-:]/gu, '').replace(/\./gu, '');
  const directory = join(root, stamp + '-prealpha-seed-policy-files');
  mkdirSync(directory, { mode: 0o700 });
  chmodSync(directory, 0o700);
  const bookmarkFile = join(directory, 'bookmark-app_auth.json');
  const inventoryFile = join(directory, 'pre-seed-inventory.json');
  const sqlFile = join(directory, 'seed.sql');
  const write = (path: string, value: string) => {
    writeFileSync(path, value, { mode: 0o600, flag: 'wx' });
    chmodSync(path, 0o600);
  };
  write(bookmarkFile, JSON.stringify({
    databaseId: input.databaseId, database: 'civicsignal-app-auth',
    accountId: input.accountId, bookmark: input.bookmark, recordedAt: input.observedAt,
  }, null, 2) + '\n');
  write(inventoryFile, JSON.stringify(input.inventory, null, 2) + '\n');
  write(sqlFile, input.sql);
  return { directory, bookmarkFile, inventoryFile, sqlFile };
}

export function parseCfQueryOutput(output: string): unknown[][] {
  const trimmed = output.trim();
  if (!trimmed) return [];
  const parsed: unknown = JSON.parse(trimmed);
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  return entries.map(entry => {
    if (!entry || typeof entry !== 'object') throw new Error('Unexpected D1 query response.');
    const record = entry as Record<string, unknown>;
    if (record.success === false || record.error) {
      throw new Error('D1 query failed: ' + JSON.stringify(record.error ?? record));
    }
    const results = record.results;
    if (results === undefined) return [];
    if (!Array.isArray(results)) throw new Error('Unexpected D1 results shape.');
    return results as unknown[];
  });
}

function cfEnv(): NodeJS.ProcessEnv {
  return { ...process.env, CLOUDFLARE_ACCOUNT_ID: PREALPHA_ACCOUNT_ID };
}

function runCf(args: string[]): string {
  try {
    return execFileSync(process.env.CIVICSIGNAL_CF_BIN ?? 'cf', args, {
      encoding: 'utf8', env: cfEnv(), stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    const detail = error && typeof error === 'object' && 'stderr' in error
      ? String((error as { stderr?: unknown }).stderr ?? '') : '';
    throw new Error('cf command failed: cf ' + args.slice(0, 3).join(' ') + (detail ? '\n' + detail.slice(0, 2000) : ''));
  }
}

export function cfQuery(sql: string, databaseId = PREALPHA_APP_AUTH_DB_ID): unknown[][] {
  const stdout = runCf(['d1', 'query', databaseId, '--sql', sql]);
  return parseCfQueryOutput(stdout);
}

export function fetchBookmark(databaseId = PREALPHA_APP_AUTH_DB_ID): string {
  const stdout = runCf(['d1', 'time-travel', 'get-bookmark', databaseId]);
  try {
    const parsed = JSON.parse(stdout) as { bookmark?: unknown };
    if (typeof parsed.bookmark === 'string' && parsed.bookmark.length > 0) return parsed.bookmark;
  } catch { /* fall through to regex */ }
  const match = /"bookmark"\s*:\s*"([^"]+)"/u.exec(stdout);
  if (!match?.[1]) throw new Error('Could not parse D1 Time Travel bookmark.');
  return match[1];
}

function rowsOf<T>(results: unknown[][] | undefined, index: number): T[] {
  return (results?.[index] ?? []) as T[];
}

export function preflightFromQueryResults(
  tables: string[], results: unknown[][], contentTables: readonly string[] = PRESERVATION_TABLES,
): SeedPreflight {
  const workspaceRows = rowsOf<{ id: string; name: string }>(results, 0);
  const ownerRows = rowsOf<{ userId: string }>(results, 1);
  const existingFiles = rowsOf<{ id: string; title: string; createdBy: string | null; createdAt: number }>(results, 2);
  const existingSetups = rowsOf<{ id: string; confirmedAt: number | null; version: number; createdLocales: string }>(results, 3);
  const existingHeads = rowsOf<{ fileId: string; currentRevisionId: string; version: number }>(results, 4);
  const existingRevisions = rowsOf<{ fileId: string; revisionId: string; sequence: number; origin: string; criteriaJson: string }>(results, 5);
  const existingWatches = rowsOf<{ fileId: string; language: string; term: string; version: string; criteriaRevisionId: string | null }>(results, 6);
  const credentialRows = rowsOf<{ status: string; version: number; displayPrefix: string }>(results, 7);
  const contentCounts: Record<string, number> = {};
  contentTables.forEach((table, index) => {
    const row = rowsOf<{ n: number }>(results, 8 + index)[0];
    contentCounts[table] = Number(row?.n ?? 0);
  });
  const workspace = workspaceRows[0] ?? null;
  return {
    workspace: workspace ? { id: workspace.id, name: workspace.name } : null,
    ownerUserId: ownerRows[0]?.userId ?? null,
    existingFiles, existingSetups, existingHeads, existingRevisions, existingWatches,
    activeCredential: credentialRows[0]
      ? { status: credentialRows[0].status, version: Number(credentialRows[0].version), displayPrefix: credentialRows[0].displayPrefix }
      : null,
    contentCounts,
    tables,
  };
}

export function readPreflight(runner: (sql: string) => unknown[][] = cfQuery): SeedPreflight {
  const tableRows = runner('SELECT name FROM sqlite_master WHERE type=\'table\' ORDER BY name;')[0] as Array<{ name?: unknown }>;
  const tables = tableRows.map(row => String(row.name ?? ''));
  const missing = REQUIRED_TABLES.filter(name => !tables.includes(name));
  if (missing.length) throw new Error('Required app-auth tables are missing: ' + missing.join(', '));
  const contentTables = PRESERVATION_TABLES.filter(name => tables.includes(name));
  const statements = [
    `SELECT id, name FROM workspace WHERE id = ${sqlString(SEED_WORKSPACE_ID)};`,
    `SELECT member.user_id AS userId FROM workspace_member AS member JOIN workspace_role AS role ON role.id = member.role_id WHERE member.workspace_id = ${sqlString(SEED_WORKSPACE_ID)} AND role.name IN ('owner','admin') ORDER BY CASE role.name WHEN 'owner' THEN 0 ELSE 1 END, member.created_at, member.user_id LIMIT 1;`,
    `SELECT id, title, created_by AS createdBy, created_at AS createdAt FROM policy_file WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)} ORDER BY created_at, id;`,
    `SELECT id, confirmed_at AS confirmedAt, version, created_locales AS createdLocales FROM policy_file_setup WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)} ORDER BY id;`,
    `SELECT file_id AS fileId, current_revision_id AS currentRevisionId, version FROM policy_file_criteria_head WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)} ORDER BY file_id;`,
    `SELECT file_id AS fileId, revision_id AS revisionId, sequence, origin, criteria_json AS criteriaJson FROM policy_file_criteria_revision WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)} ORDER BY file_id, sequence;`,
    `SELECT file_id AS fileId, language, term, version, criteria_revision_id AS criteriaRevisionId FROM policy_file_gazette_watch WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)} ORDER BY file_id, language;`,
    `SELECT status, version, display_prefix AS displayPrefix FROM workspace_retrieval_credential WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)};`,
    ...contentTables.map(table => `SELECT count(*) AS n FROM ${table} WHERE workspace_id = ${sqlString(SEED_WORKSPACE_ID)};`),
  ];
  return preflightFromQueryResults(tables, runner(statements.join('\n')), contentTables);
}

export function readPostState(ids: readonly string[], contentTables: readonly string[] = PRESERVATION_TABLES,
  runner: (sql: string) => unknown[][] = cfQuery): SeedPostState {
  const idList = ids.map(sqlString).join(', ') || "''";
  const workspace = sqlString(SEED_WORKSPACE_ID);
  const statements = [
    `SELECT id, title, created_by AS createdBy, created_at AS createdAt FROM policy_file WHERE workspace_id = ${workspace} ORDER BY created_at, id;`,
    `SELECT id, confirmed_at AS confirmedAt, version, created_locales AS createdLocales, draft_json AS draftJson, created_by AS createdBy FROM policy_file_setup WHERE workspace_id = ${workspace} AND id IN (${idList}) ORDER BY id;`,
    `SELECT file_id AS fileId, revision_id AS revisionId, sequence, previous_revision_id AS previousRevisionId, origin, actor_user_id AS actorUserId, criteria_json AS criteriaJson, reason, operation_id AS operationId, created_at AS createdAt FROM policy_file_criteria_revision WHERE workspace_id = ${workspace} AND file_id IN (${idList}) ORDER BY file_id, sequence;`,
    `SELECT file_id AS fileId, current_revision_id AS currentRevisionId, version FROM policy_file_criteria_head WHERE workspace_id = ${workspace} AND file_id IN (${idList}) ORDER BY file_id;`,
    `SELECT file_id AS fileId, language, term, version, criteria_revision_id AS criteriaRevisionId FROM policy_file_gazette_watch WHERE workspace_id = ${workspace} AND file_id IN (${idList}) ORDER BY file_id, language;`,
    ...contentTables.map(table => `SELECT count(*) AS n FROM ${table} WHERE workspace_id = ${workspace} AND file_id IN (${idList});`),
    ...contentTables.map(table => `SELECT count(*) AS n FROM ${table} WHERE workspace_id = ${workspace};`),
  ];
  const results = runner(statements.join('\n'));
  const seededContentCounts: Record<string, number> = {};
  const workspaceContentCounts: Record<string, number> = {};
  contentTables.forEach((table, index) => {
    seededContentCounts[table] = Number((results[5 + index]?.[0] as { n?: number } | undefined)?.n ?? 0);
    workspaceContentCounts[table] = Number((results[5 + contentTables.length + index]?.[0] as { n?: number } | undefined)?.n ?? 0);
  });
  return {
    allFiles: rowsOf(results, 0),
    setups: rowsOf(results, 1),
    revisions: rowsOf(results, 2),
    heads: rowsOf(results, 3),
    watches: rowsOf(results, 4),
    seededContentCounts,
    workspaceContentCounts,
  };
}

export function summarizePlan(plan: SeedPlan, preflight: SeedPreflight) {
  return {
    workspace: plan.workspace,
    ownerUserId: plan.ownerUserId,
    activeCredential: preflight.activeCredential,
    newFiles: plan.newFiles.map(file => ({
      id: file.id, slug: file.slug, title: file.title,
      criteria: criteriaFor(file), revisionId: revisionIdFor(file),
      gazetteLocales: eligiblePolicyCriteriaGazetteLanguages(criteriaFor(file)).sort(),
    })),
    skipped: plan.skipped,
    errors: plan.errors,
    plannedRowCounts: {
      policy_file: plan.newFiles.length,
      policy_file_setup: plan.newFiles.length,
      policy_file_criteria_revision: plan.newFiles.length,
      policy_file_criteria_head: plan.newFiles.length,
      policy_file_gazette_watch: plan.newFiles.reduce((sum, file) =>
        sum + eligiblePolicyCriteriaGazetteLanguages(criteriaFor(file)).length, 0),
    },
    preExisting: {
      files: preflight.existingFiles.length,
      contentCounts: preflight.contentCounts,
    },
  };
}

async function main(argv: string[]) {
  const allowed = new Set(['--dry-run', '--apply', '--print-sql']);
  for (const arg of argv) if (!allowed.has(arg)) throw new Error('Unknown argument: ' + arg);
  const apply = argv.includes('--apply');
  const printSql = argv.includes('--print-sql');
  if (argv.includes('--dry-run') && apply) throw new Error('Use either --dry-run or --apply, not both.');
  validateSeedFiles();
  const preflight = readPreflight();
  const plan = planSeed(preflight, SEED_FILES);
  const summary = summarizePlan(plan, preflight);
  if (plan.errors.length) {
    console.error(JSON.stringify({ mode: apply ? 'apply' : 'dry-run', ok: false, ...summary }, null, 2));
    process.exitCode = 1;
    return;
  }
  if (!apply) {
    const now = Date.now();
    const sql = plan.newFiles.length ? buildSeedSql(plan.newFiles, { ownerUserId: plan.ownerUserId ?? '', now }) : '';
    console.log(JSON.stringify({
      mode: 'dry-run', ok: true, databaseId: PREALPHA_APP_AUTH_DB_ID, accountId: PREALPHA_ACCOUNT_ID,
      ...summary, sqlStatements: sql ? sql.split(/;\s*(?:\n|$)/u).filter(part => part.trim() && !part.trim().startsWith('--')).length : 0,
      ...(printSql ? { sql } : {}),
    }, null, 2));
    return;
  }
  if (!plan.newFiles.length) {
    console.log(JSON.stringify({ mode: 'apply', changed: false, ok: true, databaseId: PREALPHA_APP_AUTH_DB_ID, ...summary }, null, 2));
    return;
  }
  if (!plan.ownerUserId) throw new Error('Workspace owner/admin actor is required for apply.');
  const now = Date.now();
  const observedAt = new Date().toISOString();
  const sql = buildSeedSql(plan.newFiles, { ownerUserId: plan.ownerUserId, now });
  const bookmark = fetchBookmark();
  const backup = writeProtectedBackup(DEFAULT_BACKUP_ROOT, {
    bookmark, accountId: PREALPHA_ACCOUNT_ID, databaseId: PREALPHA_APP_AUTH_DB_ID,
    observedAt, sql,
    inventory: { workspaceId: SEED_WORKSPACE_ID, observedAt, databaseId: PREALPHA_APP_AUTH_DB_ID, preflight, plan: summarizePlan(plan, preflight) },
  });
  const writeResult = cfQuery(sql);
  const applyLog = join(backup.directory, 'apply-result.json');
  writeFileSync(applyLog, JSON.stringify({ appliedAt: new Date().toISOString(), statementResults: writeResult.length, sql }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(applyLog, 0o600);
  const ids = plan.newFiles.map(file => file.id);
  const contentTables = PRESERVATION_TABLES.filter(table => preflight.tables.includes(table));
  const post = readPostState(ids, contentTables);
  const verification = verifySeedState(post, preflight, plan.newFiles, plan.ownerUserId);
  const verificationFile = join(backup.directory, 'post-seed-verification.json');
  writeFileSync(verificationFile, JSON.stringify({ verifiedAt: new Date().toISOString(), verification }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(verificationFile, 0o600);
  const output = {
    mode: 'apply', ok: verification.ok, changed: true,
    databaseId: PREALPHA_APP_AUTH_DB_ID, accountId: PREALPHA_ACCOUNT_ID,
    ...summary,
    backup: { directory: backup.directory, bookmarkFile: backup.bookmarkFile, bookmark, verificationFile },
    verification,
  };
  if (!verification.ok) {
    console.error(JSON.stringify(output, null, 2));
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(output, null, 2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }, null, 2));
    process.exitCode = 1;
  });
}
