import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import {
  eligiblePolicyCriteriaGazetteLanguages,
  policyCriteriaJson,
} from '../src/web/policy-criteria';
import {
  buildSeedSql,
  confirmationTokenFor,
  criteriaFor,
  deterministicUuid,
  operationIdFor,
  parseCfQueryOutput,
  planSeed,
  revisionIdFor,
  SEED_FILES,
  SEED_REASON,
  SEED_WORKSPACE_ID,
  SEED_WORKSPACE_NAME,
  sqlString,
  validateSeedFiles,
  verifySeedState,
  writeProtectedBackup,
  type SeedFile,
  type SeedPostState,
  type SeedPreflight,
} from '../scripts/seed-hosted-policy-files';
import { splitSqlStatements } from './helpers/home-migrations';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => SqliteDatabase;
};
const OWNER = 'owner-seed-test';
const EXISTING_FILE_ID = '57ae9bc9-3e20-5a52-8c33-803fa6ed47b8';

function seedAt(index: number): SeedFile {
  const file = SEED_FILES[index];
  if (!file) throw new Error('Missing seed file fixture at ' + index);
  return file;
}
const EXISTING_BRIEF_ID = '282882a8-973c-40a0-aa63-b2cbba1bf304';
const NOW = 1797552000000;

function emptyPreflight(overrides: Partial<SeedPreflight> = {}): SeedPreflight {
  return {
    workspace: { id: SEED_WORKSPACE_ID, name: SEED_WORKSPACE_NAME },
    ownerUserId: OWNER,
    existingFiles: [{ id: EXISTING_FILE_ID, title: 'Cosmetics regulation and ingredient safety', createdBy: OWNER, createdAt: 1 }],
    existingSetups: [],
    existingHeads: [],
    existingRevisions: [],
    existingWatches: [],
    activeCredential: { status: 'active', version: 2, displayPrefix: 'sk_live_test' },
    contentCounts: { policy_file_note: 1, policy_file_saved_brief: 1 },
    tables: [
      'workspace', 'workspace_member', 'workspace_role', 'user',
      'policy_file', 'policy_file_setup', 'policy_file_criteria_revision',
      'policy_file_criteria_head', 'policy_file_gazette_watch',
    ],
    ...overrides,
  };
}

function seededPreflightFor(file: SeedFile, overrides: {
  currentRevisionId?: string; omitHead?: boolean; omitSetup?: boolean;
} = {}): SeedPreflight {
  const criteria = criteriaFor(file);
  const languages = eligiblePolicyCriteriaGazetteLanguages(criteria);
  const revisionId = revisionIdFor(file);
  return emptyPreflight({
    existingFiles: [
      ...emptyPreflight().existingFiles,
      { id: file.id, title: file.title, createdBy: OWNER, createdAt: 2 },
    ],
    existingSetups: overrides.omitSetup ? [] : [{
      id: file.id, confirmedAt: NOW, version: 1, createdLocales: JSON.stringify(languages),
    }],
    existingHeads: overrides.omitHead ? [] : [{
      fileId: file.id, currentRevisionId: overrides.currentRevisionId ?? revisionId, version: 1,
    }],
    existingRevisions: overrides.omitHead ? [] : [{
      fileId: file.id, revisionId: overrides.currentRevisionId ?? revisionId, sequence: 1, origin: 'setup',
      criteriaJson: policyCriteriaJson(criteria),
    }],
    existingWatches: languages.map(language => ({
      fileId: file.id, language, term: language === 'en' ? criteria.termEn : criteria.termFr,
      version: deterministicUuid('civicsignal-prealpha-seed:gazette-watch-version:' + file.id + ':' + language),
      criteriaRevisionId: revisionId,
    })),
  });
}

function applyMigrations(db: SqliteDatabase) {
  const directory = 'services/home/auth-migrations';
  for (const name of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(directory, name), 'utf8');
    for (const statement of splitSqlStatements(sql)) db.exec(statement);
  }
}

function seedFixtureDatabase(): SqliteDatabase {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  applyMigrations(db);
  db.prepare('INSERT INTO workspace(id, name, slug) VALUES (?, ?, ?)').run(SEED_WORKSPACE_ID, SEED_WORKSPACE_NAME, SEED_WORKSPACE_ID);
  db.prepare('INSERT INTO user(id, name, email, email_verified) VALUES (?, ?, ?, 1)').run(OWNER, 'Seed Owner', 'seed-owner@example.test');
  db.prepare('INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES (?, ?, ?, ?)').run('seed-member', SEED_WORKSPACE_ID, OWNER, 'owner');
  db.prepare('INSERT INTO policy_file(workspace_id, id, title, created_by, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(SEED_WORKSPACE_ID, EXISTING_FILE_ID, 'Cosmetics regulation and ingredient safety', OWNER, 1000);
  db.prepare('INSERT INTO policy_file_note(workspace_id, file_id, id, author_id, body, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(SEED_WORKSPACE_ID, EXISTING_FILE_ID, 'existing-note', OWNER, 'Existing analyst note must survive.', 1000);
  db.prepare(`INSERT INTO policy_file_saved_brief
    (workspace_id, file_id, id, title, language, author_id, author_name, saved_at, request_fingerprint, copy_text, snapshot_json)
    VALUES (?, ?, ?, ?, 'en', ?, ?, ?, ?, ?, ?)`)
    .run(SEED_WORKSPACE_ID, EXISTING_FILE_ID, EXISTING_BRIEF_ID, 'Existing brief', OWNER, 'Seed Owner', 1000,
      'a'.repeat(64), 'Existing brief copy.', '{}');
  return db;
}

function postStateFromDb(db: SqliteDatabase): SeedPostState {
  const ids = SEED_FILES.map(file => file.id);
  const idList = ids.map(sqlString).join(', ');
  const all = <T>(sql: string) => db.prepare(sql).all() as unknown as T[];
  const tables = [
    'policy_file_note', 'policy_file_evidence', 'policy_file_saved_brief', 'policy_file_share',
    'policy_file_structural_link', 'policy_file_event', 'policy_file_feed_flag',
    'policy_file_feed_dismissal', 'policy_file_review_state',
  ];
  const seededContentCounts: Record<string, number> = {};
  const workspaceContentCounts: Record<string, number> = {};
  for (const table of tables) {
    seededContentCounts[table] = Number((db.prepare(`SELECT count(*) AS n FROM ${table} WHERE workspace_id = ? AND file_id IN (${idList})`)
      .get(SEED_WORKSPACE_ID) as { n: number }).n);
    workspaceContentCounts[table] = Number((db.prepare(`SELECT count(*) AS n FROM ${table} WHERE workspace_id = ?`)
      .get(SEED_WORKSPACE_ID) as { n: number }).n);
  }
  return {
    allFiles: all(`SELECT id, title, created_by AS createdBy, created_at AS createdAt FROM policy_file WHERE workspace_id = '${SEED_WORKSPACE_ID}' ORDER BY created_at, id`),
    setups: all(`SELECT id, confirmed_at AS confirmedAt, version, created_locales AS createdLocales, draft_json AS draftJson, created_by AS createdBy FROM policy_file_setup WHERE workspace_id = '${SEED_WORKSPACE_ID}' AND id IN (${idList}) ORDER BY id`),
    revisions: all(`SELECT file_id AS fileId, revision_id AS revisionId, sequence, previous_revision_id AS previousRevisionId, origin, actor_user_id AS actorUserId, criteria_json AS criteriaJson, reason, operation_id AS operationId, created_at AS createdAt FROM policy_file_criteria_revision WHERE workspace_id = '${SEED_WORKSPACE_ID}' AND file_id IN (${idList}) ORDER BY file_id, sequence`),
    heads: all(`SELECT file_id AS fileId, current_revision_id AS currentRevisionId, version FROM policy_file_criteria_head WHERE workspace_id = '${SEED_WORKSPACE_ID}' AND file_id IN (${idList}) ORDER BY file_id`),
    watches: all(`SELECT file_id AS fileId, language, term, version, criteria_revision_id AS criteriaRevisionId FROM policy_file_gazette_watch WHERE workspace_id = '${SEED_WORKSPACE_ID}' AND file_id IN (${idList}) ORDER BY file_id, language`),
    seededContentCounts,
    workspaceContentCounts,
  };
}

describe('hosted public pre-alpha policy file seed', () => {
  it('validates the six bilingual seed definitions against the real criteria schemas', () => {
    const files = validateSeedFiles();
    expect(files).toHaveLength(6);
    expect(new Set(files.map(file => file.id)).size).toBe(6);
    expect(new Set(files.map(file => file.slug)).size).toBe(6);
    for (const file of files) {
      expect(file.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
      expect(file.termEn.length).toBeGreaterThan(0);
      expect(file.termFr.length).toBeGreaterThan(0);
      expect(file.question.length).toBeGreaterThan(20);
      expect(criteriaFor(file)).toMatchObject({ termEn: file.termEn, termFr: file.termFr });
    }
    const broken = { ...seedAt(0), termEn: '', exclusionsEn: ['orphan'] };
    expect(() => validateSeedFiles([broken, seedAt(1), seedAt(2), seedAt(3)])).toThrow();
    expect(() => validateSeedFiles([{ ...seedAt(0), id: 'not-a-uuid' }, seedAt(1), seedAt(2), seedAt(3)])).toThrow(/UUID/u);
  });

  it('plans only absent files and preserves existing seeded, edited, partial and colliding rows', () => {
    const blank = planSeed(emptyPreflight(), SEED_FILES);
    expect(blank.errors).toEqual([]);
    expect(blank.newFiles).toHaveLength(6);
    expect(blank.skipped).toEqual([]);

    const already = planSeed(seededPreflightFor(seedAt(0)), SEED_FILES);
    expect(already.errors).toEqual([]);
    expect(already.newFiles).toHaveLength(5);
    expect(already.skipped).toEqual([{ id: seedAt(0).id, title: seedAt(0).title, status: 'already-seeded' }]);

    const edited = planSeed(seededPreflightFor(seedAt(0), { currentRevisionId: 'user-edit-revision' }), SEED_FILES);
    expect(edited.errors).toEqual([]);
    expect(edited.newFiles).toHaveLength(5);
    expect(edited.skipped[0]?.status).toBe('existing-modified');

    const collision = emptyPreflight({
      existingFiles: [{ id: seedAt(0).id, title: 'Different title', createdBy: OWNER, createdAt: 2 }],
    });
    const collisionPlan = planSeed(collision, SEED_FILES);
    expect(collisionPlan.errors.join(' ')).toContain('Seed id collision');
    expect(collisionPlan.newFiles.map(file => file.id)).not.toContain(seedAt(0).id);

    const partial = seededPreflightFor(seedAt(0), { omitHead: true });
    const partialPlan = planSeed(partial, SEED_FILES);
    expect(partialPlan.errors.join(' ')).toContain('no criteria head');
    expect(partialPlan.newFiles.map(file => file.id)).not.toContain(seedAt(0).id);

    const orphan = emptyPreflight({
      existingSetups: [{ id: seedAt(0).id, confirmedAt: NOW, version: 1, createdLocales: '[]' }],
    });
    expect(planSeed(orphan, SEED_FILES).errors.join(' ')).toContain('Orphan setup');

    const missingWorkspace = planSeed(emptyPreflight({ workspace: null }), SEED_FILES);
    expect(missingWorkspace.errors).toContain('Workspace not found: ' + SEED_WORKSPACE_ID);
  });

  it('escapes SQL strings and creates deterministic UUIDs', () => {
    expect(sqlString("O'Brien's")).toBe("'O''Brien''s'");
    const first = deterministicUuid('stable-seed-name');
    expect(first).toBe(deterministicUuid('stable-seed-name'));
    expect(first).not.toBe(deterministicUuid('other-seed-name'));
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  });

  it('executes the generated SQL against the real migration schema idempotently and verifies it', () => {
    const db = seedFixtureDatabase();
    try {
      const sql = buildSeedSql(SEED_FILES, { ownerUserId: OWNER, now: NOW });
      for (const statement of splitSqlStatements(sql)) db.exec(statement);
      const countsAfterFirst = {
        files: Number((db.prepare('SELECT count(*) AS n FROM policy_file WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        setups: Number((db.prepare('SELECT count(*) AS n FROM policy_file_setup WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        revisions: Number((db.prepare('SELECT count(*) AS n FROM policy_file_criteria_revision WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        heads: Number((db.prepare('SELECT count(*) AS n FROM policy_file_criteria_head WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        watches: Number((db.prepare('SELECT count(*) AS n FROM policy_file_gazette_watch WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
      };
      expect(countsAfterFirst).toEqual({ files: 7, setups: 6, revisions: 6, heads: 6, watches: 9 });
      expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

      // Repeating the same generated SQL must not duplicate any row.
      for (const statement of splitSqlStatements(sql)) db.exec(statement);
      expect({
        files: Number((db.prepare('SELECT count(*) AS n FROM policy_file WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        setups: Number((db.prepare('SELECT count(*) AS n FROM policy_file_setup WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        revisions: Number((db.prepare('SELECT count(*) AS n FROM policy_file_criteria_revision WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        heads: Number((db.prepare('SELECT count(*) AS n FROM policy_file_criteria_head WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
        watches: Number((db.prepare('SELECT count(*) AS n FROM policy_file_gazette_watch WHERE workspace_id = ?').get(SEED_WORKSPACE_ID) as { n: number }).n),
      }).toEqual(countsAfterFirst);

      // Pre-existing pilot rows remain intact.
      expect(db.prepare('SELECT title FROM policy_file WHERE id = ?').get(EXISTING_FILE_ID)).toEqual({ title: 'Cosmetics regulation and ingredient safety' });
      expect(db.prepare('SELECT body FROM policy_file_note WHERE file_id = ?').get(EXISTING_FILE_ID)).toEqual({ body: 'Existing analyst note must survive.' });
      expect(db.prepare('SELECT title FROM policy_file_saved_brief WHERE id = ?').get(EXISTING_BRIEF_ID)).toEqual({ title: 'Existing brief' });

      const preflight = emptyPreflight({
        contentCounts: {
          policy_file_note: 1, policy_file_evidence: 0, policy_file_saved_brief: 1, policy_file_share: 0,
          policy_file_structural_link: 0, policy_file_event: 0, policy_file_feed_flag: 0,
          policy_file_feed_dismissal: 0, policy_file_review_state: 0,
        },
        tables: [
          'workspace', 'workspace_member', 'workspace_role', 'user', 'policy_file', 'policy_file_setup',
          'policy_file_criteria_revision', 'policy_file_criteria_head', 'policy_file_gazette_watch',
          'policy_file_note', 'policy_file_evidence', 'policy_file_saved_brief', 'policy_file_share',
          'policy_file_structural_link', 'policy_file_event', 'policy_file_feed_flag',
          'policy_file_feed_dismissal', 'policy_file_review_state',
        ],
      });
      const verification = verifySeedState(postStateFromDb(db), preflight, SEED_FILES, OWNER);
      expect(verification.errors).toEqual([]);
      expect(verification.ok).toBe(true);
      expect(verification.rowCounts).toEqual({
        policy_file: 6, policy_file_setup: 6, policy_file_criteria_revision: 6,
        policy_file_criteria_head: 6, policy_file_gazette_watch: 9,
      });
      expect(verification.seeded.map(row => row.id)).toEqual(SEED_FILES.map(file => file.id));
      const pharmacare = verification.seeded.find(row => row.title === 'Pharmacare and prescription drug coverage');
      expect(pharmacare?.gazetteWatches).toEqual([]);
      const housing = verification.seeded.find(row => row.title === 'Housing supply and affordability');
      expect(housing?.gazetteWatches.map(row => row.term)).toEqual(['logement']);
      expect(SEED_REASON.length).toBeGreaterThan(0);
      expect(confirmationTokenFor(seedAt(0))).toBe('prealpha-seed:' + seedAt(0).id + ':confirmation:v1');
      expect(operationIdFor(seedAt(0))).toBe('prealpha-seed:' + seedAt(0).id + ':setup:v1');
    } finally {
      db.close();
    }
  });

  it('detects verification regressions without altering data', () => {
    const file = seedAt(0);
    const preflight = emptyPreflight({ existingFiles: [], contentCounts: { policy_file_note: 0 } });
    const post: SeedPostState = {
      allFiles: [{ id: file.id, title: file.title, createdBy: OWNER, createdAt: NOW }],
      setups: [],
      revisions: [],
      heads: [],
      watches: [],
      seededContentCounts: { policy_file_note: 1 },
      workspaceContentCounts: { policy_file_note: 1 },
    };
    const result = verifySeedState(post, preflight, [file], OWNER);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('Missing policy_file_setup');
    expect(result.errors.join(' ')).toContain('Missing criteria revision');
    expect(result.errors.join(' ')).toContain('Unexpected fabricated content');
    expect(result.errors.join(' ')).toContain('Pre-existing content count changed');
  });

  it('writes a protected bookmark and inventory backup outside the repository layout', () => {
    const root = mkdtempSync(join(tmpdir(), 'civicsignal-seed-backup-'));
    try {
      const backup = writeProtectedBackup(root, {
        bookmark: '0000006a-00000000-00005145-testbookmark',
        accountId: 'account-test', databaseId: 'db-test',
        observedAt: '2026-12-18T02:30:00.123Z',
        inventory: { workspaceId: SEED_WORKSPACE_ID, note: 'preflight inventory' },
        sql: 'SELECT 1;\n',
      });
      expect(backup.directory).toBe(join(root, '20261218T023000123Z-prealpha-seed-policy-files'));
      expect(statSync(backup.directory).mode & 0o777).toBe(0o700);
      expect(statSync(backup.bookmarkFile).mode & 0o777).toBe(0o600);
      expect(JSON.parse(readFileSync(backup.bookmarkFile, 'utf8'))).toMatchObject({
        databaseId: 'db-test', bookmark: '0000006a-00000000-00005145-testbookmark',
      });
      expect(JSON.parse(readFileSync(backup.inventoryFile, 'utf8'))).toMatchObject({ workspaceId: SEED_WORKSPACE_ID });
      expect(readFileSync(backup.sqlFile, 'utf8')).toContain('SELECT 1;');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('parses cf d1 query output and rejects failed statements', () => {
    expect(parseCfQueryOutput(JSON.stringify([{ results: [{ n: 1 }], success: true }]))).toEqual([[{ n: 1 }]]);
    expect(parseCfQueryOutput(JSON.stringify({ results: [], success: true }))).toEqual([[]]);
    expect(() => parseCfQueryOutput(JSON.stringify([{ success: false, error: 'boom' }]))).toThrow(/boom/u);
  });
});
