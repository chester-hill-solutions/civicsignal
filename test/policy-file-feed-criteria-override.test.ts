import { readFile, readdir } from 'node:fs/promises';
import { Miniflare } from 'miniflare';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPolicyFiles } from '../src/web/policy-files.server';
import { policyFileFeedQuery, readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import type { PolicyCriteria } from '../src/web/policy-criteria';

const fileId = 'c0d0a500-0d54-4f4a-9c92-8f5746db0f15';
const actor = { workspaceId: 'criteria-override-workspace', userId: 'owner', fileId };
const secret = 'criteria-override-test-secret-that-is-long-enough';

function migrationStatements(sql: string): string[] {
  return sql.split(/;\s*(?=(?:CREATE|INSERT|UPDATE|DELETE|ALTER|DROP|PRAGMA)\b)/iu)
    .map(statement => statement.trim())
    .filter(Boolean);
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('policy feed current criteria override in disposable D1', () => {
  let worker: Miniflare;
  let db: D1Database;

  beforeAll(async () => {
    const name = 'policy-feed-criteria-override-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    db = await worker.getD1Database('DB', name);
    for (const filename of (await readdir('services/home/auth-migrations')).filter(name => name.endsWith('.sql')).sort()) {
      const sql = await readFile(`services/home/auth-migrations/${filename}`, 'utf8');
      await db.batch(migrationStatements(sql).map(statement => db.prepare(statement)));
    }
    await db.batch([
      db.prepare("INSERT INTO workspace(id,name) VALUES (?1,'Criteria override')").bind(actor.workspaceId),
      db.prepare("INSERT INTO user(id,name,email,email_verified) VALUES ('owner','Owner','owner@example.test',1)"),
      db.prepare("INSERT INTO workspace_member(id,workspace_id,user_id,role_id) VALUES ('member',?1,'owner','owner')").bind(actor.workspaceId),
      db.prepare("INSERT INTO policy_file(workspace_id,id,title,created_by) VALUES (?1,?2,'Current criteria', 'owner')").bind(actor.workspaceId, fileId),
      db.prepare(`INSERT INTO policy_file_setup(workspace_id,id,created_by,draft_json,version,updated_at,confirmed_at,confirmation_token)
        VALUES (?1,?2,'owner',?3,1,1,1,'confirmed')`).bind(actor.workspaceId, fileId, JSON.stringify({
          title: 'Current criteria', question: '', termEn: 'stale', termFr: '', exclusionsEn: [], exclusionsFr: [],
        })),
    ]);
    const files = createPolicyFiles(db, { evidenceSecret: secret });
    const evidenceProof = await files.issueEvidenceProof(actor, {
      sourceId: 'acts-en-1', act: 'Current Policy Act', section: '1', language: 'en',
      citation: 'Current Policy Act, s. 1', sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/C-1/section-1.html',
      attribution: 'Justice Laws Website', excerpt: null,
    });
    if (!evidenceProof) throw new Error('Could not issue statute fixture proof.');
    await files.saveEvidence({ ...actor, proof: evidenceProof });
  });

  afterAll(async () => { await worker?.dispose(); });

  it('uses the trusted current criteria instead of stale confirmed setup without requesting any source', async () => {
    const criteria: PolicyCriteria = { question: '', termEn: 'current', termFr: 'courant',
      exclusionsEn: [], exclusionsFr: [] };
    expect(policyFileFeedQuery(criteria, 'fr')).toMatchObject({
      question: '', termEn: 'current', termFr: 'courant', language: 'fr', limit: 20,
    });

    const feed = await readPolicyFileFeed(db, actor, { language: 'fr', criteria });
    expect(feed.observation).toMatchObject({ outcome: 'unknown', monitoredLanguages: ['en', 'fr'] });
    expect(feed.rows.find(row => row.recordKey === 'evidence:acts-en-1:en')?.matchReasons).toContain('term');
    expect(feed.checkedAt).toBeNull();
  }, 20_000);
});
