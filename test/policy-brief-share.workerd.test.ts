import { Miniflare } from 'miniflare';
import { RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { attributionFor } from '@chester-hill-solutions/corpus';
import { STATUTES_CANADA, CANADA_GAZETTE, HANSARD_FEDERAL, POLICIES_BY_ID, policyFor } from '../src/corpora/policies';
import { gazetteRecordId } from '../src/corpora/gazette';
import { hansardSpeechId } from '../src/corpora/hansard';
import { policyBriefSourceKey } from '../src/web/policy-brief';
import { createPolicyBriefCorrections } from '../src/web/policy-brief-corrections.server';
import { createPolicyBriefShares } from '../src/web/policy-brief-share.server';
import { appEnv } from '../services/home/app/env.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { loader as loadRecipientShare } from '../services/home/app/routes/policy-brief-share';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const workspaceId = 'brief-share-workspace';
const fileId = 'brief-share-file';
const parentBriefId = '11111111-1111-4111-8111-111111111111';
const base = 1_760_000_000_000;
const dayMs = 24 * 60 * 60 * 1000;
const actor = (userId: string) => ({ workspaceId, userId });

// Local Workerd D1 pays a cold start per file; individual cases stay well under this.
vi.setConfig({ testTimeout: 30_000 });

type PublicSourceFixture = Parameters<typeof policyBriefSourceKey>[0] & {
  author: string; savedAt: number; watchId: string;
  redistribution?: string; licenceUrl?: string; rightsSnapshot?: unknown;
};
const statuteExcerpt = 'A'.repeat(STATUTES_CANADA.excerptMaxChars);
const publicSource: PublicSourceFixture = {
  source: 'statute', sourceId: 'acts-en-1002', revisionId: 'rev-2026-01',
  revisionBasis: 'metadata-fingerprint-v1', language: 'en',
  citation: 'Canada Housing Act, s. 4',
  sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/H-1/section-4.html',
  officialUrl: 'https://laws-lois.justice.gc.ca/eng/acts/H-1/section-4.html',
  act: 'Canada Housing Act', section: '4',
  excerpt: statuteExcerpt,
  anchors: [{ kind: 'statute-section', sourceId: 'acts-en-1002', section: '4', start: 0, end: statuteExcerpt.length }],
  attribution: 'Forged attribution must be ignored.', redistribution: 'metadata-only',
  licenceUrl: 'https://attacker.example/licence',
  rightsSnapshot: { corpusId: 'forged', redistribution: 'open', excerptMaxChars: 99 },
  author: 'Member Name', savedAt: 42, watchId: 'internal-watch',
};
const publicSourceKey = policyBriefSourceKey(publicSource);

const gazetteIssue = { part: 'II', language: 'en', issueDate: '2026-04-22', volume: 160, issueNumber: 8 } as const;
const gazetteUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors123-eng.html';
const gazetteSourceId = gazetteRecordId(gazetteIssue, 'sor-2026-123');
const correctionProof = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-29/html/private-correction-proof.html';
const correctionReason = 'Operator-only correction explanation';
const gazetteOriginal = {
  source: 'gazette', sourceId: gazetteSourceId, language: 'en',
  revisionId: 'b'.repeat(64), revisionBasis: 'source-feed-metadata-fingerprint-v1',
  sourceEvent: {
    position: 1, nativeId: gazetteSourceId, metadataFingerprint: 'b'.repeat(64), eventKind: 'added',
  },
  citation: 'Canada Gazette, Part II', title: 'Regulations', kind: 'added',
  officialUrl: gazetteUrl, sourceUrl: gazetteUrl,
  excerpt: 'Private Gazette excerpt',
  gazette: { part: 'II', kind: 'added', publicationDate: gazetteIssue.issueDate, observedAt: '2026-04-23T00:00:00Z' },
};
const gazetteCorrection = {
  ...gazetteOriginal, revisionId: 'd'.repeat(64), citation: 'Corrected Canada Gazette citation', kind: 'corrected',
  sourceEvent: { ...gazetteOriginal.sourceEvent, position: 2, metadataFingerprint: 'd'.repeat(64), eventKind: 'corrected' },
  gazette: { ...gazetteOriginal.gazette, kind: 'corrected' },
};

function gazetteSnapshot(source: Omit<typeof gazetteOriginal, 'sourceEvent'> & {
  sourceEvent?: typeof gazetteOriginal.sourceEvent;
} = gazetteOriginal) {
  return { ...snapshot, references: [{ number: 1, source }] };
}

const snapshot = {
  snapshotVersion: 2,
  references: [
    { number: 1, source: publicSource },
    { number: 2, source: { ...publicSource, sourceId: 'statute:insecure',
      sourceUrl: 'http://insecure.example/act', officialUrl: 'http://insecure.example/act' } },
    { number: 3, source: { ...publicSource, sourceId: 'statute:credentialed',
      sourceUrl: 'https://user:secret@internal.example/act', officialUrl: 'https://user:secret@internal.example/act' } },
    { number: 4, source: { ...publicSource, sourceId: 'statute:unlinked', sourceUrl: null, officialUrl: null } },
    { number: 5, source: { ...publicSource, sourceId: 'statute:localhost',
      sourceUrl: 'https://localhost/act', officialUrl: 'https://localhost/act' } },
    { number: 6, source: { ...publicSource, sourceId: 'statute:private-ip',
      sourceUrl: 'https://10.2.3.4/act', officialUrl: 'https://10.2.3.4/act' } },
    { number: 7, source: { ...publicSource, sourceId: 'statute:forged-open-policy',
      attribution: 'Forged attribution', redistribution: 'open', licenceUrl: 'https://attacker.example/licence',
      anchors: [{ kind: 'statute-section', sourceId: 'statute:forged-open-policy', section: '4', start: 0, end: statuteExcerpt.length }],
      rightsSnapshot: { corpusId: STATUTES_CANADA.id, redistribution: 'open', excerptMaxChars: 4000 } } },
  ],
  notes: [{ note: { id: 'note-1', author: 'Member Name', body: 'Internal analysis only',
    sourceUrl: 'http://insecure.example/note', citation: 'Internal note citation' }, reference: null }],
  memberships: [{ userId: 'owner', workspaceId, role: 'owner' }],
  workspaceId: 'workspace-secret', fileId: 'file-secret', briefId: 'brief-secret', userId: 'user-secret',
  provisionChecks: [{
    watch: {
      id: 'watch-1', sourceId: 'acts-en-1002', language: 'en', citation: 'Canada Housing Act, s. 4',
      sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/h-1/', followedAt: 1,
      lastCheck: {
        scope: { sourceId: 'acts-en-1002', language: 'en' },
        recordedWindow: { since: '2026-01-01T00:00:00.000Z', until: '2026-01-08T00:00:00.000Z' },
        coverage: { status: 'observed-only', revision: 'abcdef1', asOf: '2026-01-08', lastRunAt: '2026-01-08T00:00:00.000Z' },
        items: [{ id: 1, rowId: 'row-1', change: 'changed', occurredAt: '2026-01-02',
          recordedAt: '2026-01-03T00:00:00.000Z', sourceUrl: 'http://insecure.example/change' }],
        checkedAt: '2026-01-08T00:00:00.000Z',
      },
    },
    details: ['Last completed check · Jan 8, 2026'],
    events: [{ id: 1, kind: 'changed', sourceUrl: 'http://insecure.example/change', dates: 'Revised · Jan 2, 2026' }],
    empty: null,
  }],
  skeleton: { sections: [{ heading: 'Why it matters', bullets: [
    { text: 'Internal analysis only', sourceKey: publicSourceKey, reference: 1 },
    { text: 'A public-cited source summary.', sourceKey: publicSourceKey, reference: 1 },
  ] }] },
};

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('policy brief shares in local Workerd D1', () => {
  const workerName = 'policy-brief-share-workerd-test';
  const bindings = ['DB', 'EXTERNAL_CORRECTION_DB', 'INTERNAL_CORRECTION_DB',
    'REISSUE_DB', 'REISSUE_REJECTION_DB', 'REISSUE_RACE_DB'] as const;
  let worker: Miniflare;
  let database: D1Database;
  let shares: ReturnType<typeof createPolicyBriefShares>;
  let clock = base;

  async function watermark(table: string) {
    const row = await database.prepare(`SELECT COALESCE(MAX(rowid), 0) AS mark FROM ${table}`).first<{ mark: number }>();
    return row?.mark ?? 0;
  }

  async function insertBrief(id: string, title: string, stored: unknown, scope = { workspaceId, fileId }) {
    await database.prepare(`INSERT INTO policy_file_saved_brief(
        workspace_id, file_id, id, title, language, author_id, author_name, saved_at,
        request_fingerprint, copy_text, snapshot_json)
      VALUES (?, ?, ?, ?, 'en', 'member', 'Member', ?, ?, ?, ?)`)
      .bind(scope.workspaceId, scope.fileId, id, title, base, 'a'.repeat(64), 'Brief copy', JSON.stringify(stored)).run();
  }

  async function publishSnapshot(stored: unknown, audience: 'internal' | 'external' = 'external',
    scope = { workspaceId, fileId }) {
    const briefId = crypto.randomUUID();
    await insertBrief(briefId, 'Rights test brief', stored, scope);
    const published = await shares.publish({ ...scope, userId: 'owner' }, { fileId: scope.fileId, briefId, audience, lifetimeDays: 7 });
    const resolved = await shares.resolve(published.token,
      audience === 'internal' ? { userId: 'member' } : undefined);
    return { briefId, published, snapshot: resolved?.snapshot ?? {} };
  }

  async function seedGazetteCorrectionEvents() {
    const old = gazetteOriginal.sourceEvent;
    const observedAt = gazetteOriginal.gazette.observedAt;
    const eventKey = 'a'.repeat(64);
    const statements = [gazetteOriginal, gazetteCorrection].flatMap(source => {
      const event = source.sourceEvent;
      const payload = { label: source.citation, editionId: 'ii', part: gazetteIssue.part,
        publicationDate: gazetteIssue.issueDate, citationUrl: gazetteUrl };
      const provenance = { adapter: 'source-feed-fingerprint-v1', sourceObservations: [
        { feedSequenceId: event.position, rawSourceKind: event.eventKind, sourceObservedAt: observedAt },
      ] };
      const observationId = `gazette-observation-${event.position}`;
      return [
        database.prepare(`INSERT INTO policy_file_event(event_id, workspace_id, file_id, position, source, native_id,
            language, revision_fingerprint, event_kind, source_url, published_at, published_precision, event_at, event_precision,
            first_observed_at, payload_json, provenance_json)
          VALUES (?, ?, ?, ?, 'gazette', ?, 'en', ?, ?, ?, ?, 'day', ?, 'instant', ?, ?, ?)`)
          .bind(`gazette-event-${event.position}`, workspaceId, fileId, event.position, event.nativeId,
            event.metadataFingerprint, event.eventKind, gazetteUrl, payload.publicationDate, observedAt, observedAt,
            JSON.stringify(payload), JSON.stringify(provenance)),
        database.prepare(`INSERT INTO policy_file_event_source_observation(observation_id, workspace_id, file_id,
            source, language, partition_key, run_id, page_id, page_fingerprint, started_at, ended_at, outcome, known_gaps_json)
          VALUES (?, ?, ?, 'gazette', 'en', 'fixture', ?, '1', ?, ?, ?, 'partial', '[]')`)
          .bind(observationId, workspaceId, fileId, observationId, event.metadataFingerprint, observedAt, observedAt),
        database.prepare(`INSERT INTO policy_file_event_match(workspace_id, file_id, event_position, observation_id,
            rule_revision_id, reason_codes_json, origin)
          VALUES (?, ?, ?, ?, 'fixture-rule', '["watch-term-before"]', 'live')`)
          .bind(workspaceId, fileId, event.position, observationId),
      ];
    });
    await database.batch([
      ...statements,
      database.prepare(`INSERT INTO policy_file_gazette_reference(workspace_id, file_id, event_key, language,
          label, source_url, part, kind, publication_date, observed_at)
        VALUES (?, ?, ?, 'en', ?, ?, 'II', 'added', ?, ?)`)
        .bind(workspaceId, fileId, eventKey, gazetteOriginal.citation, gazetteUrl, gazetteIssue.issueDate, observedAt),
      database.prepare(`INSERT INTO policy_file_gazette_reference_event_link(workspace_id, file_id, event_key, position)
        VALUES (?, ?, ?, ?)`).bind(workspaceId, fileId, eventKey, old.position),
    ]);
  }

  async function attestGazetteCorrection(briefId: string) {
    const attestation = await createPolicyBriefCorrections(database).attest(actor('owner'), {
      fileId, briefId, oldPosition: gazetteOriginal.sourceEvent.position, correctionPosition: 2,
      proofUrl: correctionProof, reason: correctionReason,
    });
    expect(attestation).toEqual({ state: 'attested' });
  }

  async function savedRevision(parentId: string, stored: unknown, scope = { workspaceId, fileId }) {
    const id = crypto.randomUUID();
    await insertBrief(id, 'Reviewed revision', stored, scope);
    await database.prepare(`INSERT INTO policy_brief_revision(
        workspace_id, file_id, parent_brief_id, child_brief_id, created_by, created_at)
      VALUES (?, ?, ?, ?, 'owner', ?)`).bind(scope.workspaceId, scope.fileId, parentId, id, clock).run();
    return id;
  }

  function shareBytes(shareId: string) {
    return database.prepare(`SELECT snapshot_json, expires_at, revoked_at, revoked_by, correction_state, token_hash
      FROM policy_brief_share WHERE workspace_id = ? AND file_id = ? AND id = ?`).bind(workspaceId, fileId, shareId).first();
  }

  function sharesWithRaceBeforeBatch(race: () => Promise<unknown>) {
    const proxy = new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'batch') {
          return async (statements: D1PreparedStatement[]) => {
            await race();
            return target.batch(statements);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    return createPolicyBriefShares(proxy, { now: () => clock });
  }

  async function recipientView(token: string) {
    const context = new RouterContextProvider();
    context.set(appEnv, { APP_AUTH_DB: database });
    const url = new URL(`https://civicsignal.test/brief-share/${token}`);
    const time = vi.spyOn(Date, 'now').mockReturnValue(clock);
    try {
      const result = await loadRecipientShare({
        context, request: new Request(url), url, params: { token }, pattern: '/brief-share/:token',
      });
      return result.data;
    } finally {
      time.mockRestore();
    }
  }

  async function accessRows(mark: number) {
    const { results } = await database.prepare(`SELECT workspace_id AS workspaceId, file_id AS fileId,
        brief_id AS briefId, share_id AS shareId, outcome
      FROM policy_brief_share_access WHERE rowid > ? ORDER BY rowid`).bind(mark).all<{
      workspaceId: string | null; fileId: string | null; briefId: string | null; shareId: string | null; outcome: string;
    }>();
    return results;
  }

  function sharesWithRaceBeforeRead(matches: (query: string) => boolean, race: () => Promise<unknown>) {
    let armed = true;
    const raceDatabase = new Proxy(database, {
      get(target, property, receiver) {
        if (property === 'prepare') {
          return (query: string) => {
            const statement = target.prepare(query);
            if (!matches(query)) return statement;
            const wrapStatement = (wrapped: D1PreparedStatement): D1PreparedStatement =>
              new Proxy(wrapped, {
                get(statementTarget, method, statementReceiver) {
                  if (method === 'first') {
                    return async <T = Record<string, unknown>>() => {
                      if (armed) {
                        armed = false;
                        await race();
                      }
                      return statementTarget.first<T>();
                    };
                  }
                  if (method === 'bind') {
                    return (...values: Parameters<D1PreparedStatement['bind']>) =>
                      wrapStatement(statementTarget.bind(...values));
                  }
                  const value = Reflect.get(statementTarget, method, statementReceiver);
                  return typeof value === 'function' ? value.bind(statementTarget) : value;
                },
              });
            return wrapStatement(statement);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }) as D1Database;
    return createPolicyBriefShares(raceDatabase, { now: () => clock });
  }

  function sharesWithMemberRemovalBeforeStatusRead() {
    return sharesWithRaceBeforeRead(query => query.includes('AS correctionState') && query.includes('share.version'),
      () => database.prepare('DELETE FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
        .bind(workspaceId, 'member').run());
  }

  beforeAll(async () => {
    const env = Object.fromEntries(bindings.map(binding =>
      [binding, { type: 'd1' as const, id: `${workerName}-${binding}`, dev: { remote: false } }]));
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name: workerName, compatibilityDate: '2026-10-22', env,
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    await applyHomeAuthMigrations(await worker.getD1Database('DB', workerName));
  });

  async function seedWorkspaceFixture() {
    clock = base;
    shares = createPolicyBriefShares(database, { now: () => clock });
    await database.batch([
      database.prepare('INSERT INTO workspace(id, name) VALUES (?, ?)').bind(workspaceId, 'Brief share test'),
      database.prepare(`INSERT INTO "user"(id, name, email, email_verified) VALUES
        ('owner', 'Owner', 'owner@brief.example', 1),
        ('admin', 'Admin', 'admin@brief.example', 1),
        ('member', 'Member', 'member@brief.example', 1),
        ('viewer', 'Viewer', 'viewer@brief.example', 1),
        ('outsider', 'Outsider', 'outsider@brief.example', 1),
        ('other-workspace-member', 'Other workspace member', 'other@brief.example', 1)`),
      database.prepare('INSERT INTO workspace(id, name) VALUES (?, ?)')
        .bind('other-brief-workspace', 'Other brief workspace'),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('owner-member', ?, 'owner', 'owner'),
        ('admin-member', ?, 'admin', 'admin'),
        ('member-member', ?, 'member', 'member'),
        ('viewer-member', ?, 'viewer', 'viewer')`).bind(workspaceId, workspaceId, workspaceId, workspaceId),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id)
        VALUES ('other-workspace-member-row', 'other-brief-workspace', 'other-workspace-member', 'member')`),
      database.prepare('INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES (?, ?, ?, ?)')
        .bind(workspaceId, fileId, 'Housing brief', 'owner'),
    ]);
    await insertBrief(parentBriefId, 'Housing brief', snapshot);
  }

  beforeEach(async () => {
    database = await worker.getD1Database('DB', workerName);
    await database.batch([
      database.prepare('DELETE FROM workspace'),
      database.prepare('DELETE FROM "user"'),
    ]);
    await seedWorkspaceFixture();
  });

  async function useGazetteFixture(binding: Exclude<(typeof bindings)[number], 'DB'>) {
    // Gazette rows are append-only; each scenario seeds a separate fixture database.
    database = await worker.getD1Database(binding, workerName);
    await applyHomeAuthMigrations(database);
    await seedWorkspaceFixture();
    await seedGazetteCorrectionEvents();
  }

  afterAll(async () => { await worker?.dispose(); });

  it('lets a member publish an internal share and denies an external one', async () => {
    const published = await shares.publish(actor('member'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    expect(published.token).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(published.expiresAt).toBe(base + 7 * dayMs);

    await expect(shares.publish(actor('member'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 30,
    })).rejects.toMatchObject({ code: 'forbidden', status: 403 });

    await expect(shares.publish(actor('member'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 1,
    })).rejects.toMatchObject({ code: 'invalid' });
  });

  it('lets owners and admins publish external shares', async () => {
    const byOwner = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 7,
    });
    const byAdmin = await shares.publish(actor('admin'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 30,
    });
    expect(byOwner.expiresAt).toBe(base + 7 * dayMs);
    expect(byAdmin.expiresAt).toBe(base + 30 * dayMs);
  });

  it('classifies without content and requires current exact-file access for internal recipients', async () => {
    const published = await shares.publish(actor('member'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });

    expect(await shares.classify(published.token)).toBe('internal');
    expect(await shares.classify('unknown-token-value')).toBeNull();
    expect(await shares.authorizeInternal(published.token, { userId: 'member' }))
      .toEqual({ workspaceId });
    expect(await shares.authorizeInternal(published.token, { userId: 'outsider' })).toBeNull();
    expect(await shares.authorizeInternal(published.token, { userId: 'other-workspace-member' })).toBeNull();

    // The external/no-login path and an internal correction lookup disclose no
    // state until the recipient is authenticated and entitled to this file.
    expect(await shares.resolve(published.token)).toBeNull();
    expect(await shares.correctionNotice(published.token)).toBeNull();
    const ignoredClientScope = {
      userId: 'owner', workspaceId: 'other-brief-workspace', fileId: 'unrelated-file',
    };
    expect(await shares.resolve(published.token, ignoredClientScope))
      .toMatchObject({ snapshot: { title: 'Housing brief' } });
    const forgedScope = {
      userId: 'other-workspace-member', workspaceId, fileId,
    };
    expect(await shares.resolve(published.token, forgedScope)).toBeNull();
    expect(await shares.resolve(published.token, { userId: 'member' }))
      .toMatchObject({ snapshot: { title: 'Housing brief' }, expiresAt: published.expiresAt });
    await shares.setCorrection(actor('owner'), {
      shareId: published.shareId, state: 'correction-needed', reason: 'Confirm the citation',
    });
    expect(await shares.correctionNotice(published.token, { userId: 'member' }))
      .toMatchObject({ correctionState: 'correction-needed', revokedAt: null });

    await database.prepare('DELETE FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind(workspaceId, 'member').run();
    expect(await shares.authorizeInternal(published.token, { userId: 'member' })).toBeNull();
    expect(await shares.resolve(published.token, { userId: 'member' })).toBeNull();
    expect(await shares.correctionNotice(published.token, { userId: 'member' })).toBeNull();
  });

  it('rechecks membership in status reads and does not log after a membership race', async () => {
    const published = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    await shares.setCorrection(actor('owner'), {
      shareId: published.shareId, state: 'correction-needed', reason: 'Confirm the citation',
    });
    clock = published.expiresAt;

    // The D1 proxy removes the member after the ordinary preflight completes,
    // immediately before the status SELECT executes.
    const correctionRace = sharesWithMemberRemovalBeforeStatusRead();
    expect(await correctionRace.correctionNotice(published.token, { userId: 'member' })).toBeNull();
    expect(await database.prepare('SELECT 1 FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind(workspaceId, 'member').first()).toBeNull();

    // Restore the member for a separate resolve race, then ensure the denied
    // expired outcome does not leave a share-specific access row behind.
    await database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id)
      VALUES ('member-member', ?, 'member', 'member')`).bind(workspaceId).run();
    const mark = await watermark('policy_brief_share_access');
    const resolveRace = sharesWithMemberRemovalBeforeStatusRead();
    expect(await resolveRace.resolve(published.token, { userId: 'member' })).toBeNull();
    expect(await accessRows(mark)).toEqual([]);
    expect(await database.prepare('SELECT 1 FROM workspace_member WHERE workspace_id = ? AND user_id = ?')
      .bind(workspaceId, 'member').first()).toBeNull();
  });

  it('keeps the no-login resolver external-only and withholds internal identifiers from public results', async () => {
    const internal = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    const external = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 7,
    });

    expect(await shares.classify(internal.token)).toBe('internal');
    expect(await shares.classify(external.token)).toBe('external');
    expect(await shares.authorizeInternal(external.token, { userId: 'outsider' })).toBeNull();
    expect(await shares.resolve(internal.token)).toBeNull();
    const publicResult = await shares.resolve(external.token);
    expect(publicResult?.snapshot).toMatchObject({ title: 'Housing brief' });
    expect(publicResult).not.toHaveProperty('workspaceId');
    expect(publicResult).not.toHaveProperty('fileId');
    expect(publicResult).not.toHaveProperty('briefId');
  });

  it('returns null and logs the matching outcome for unknown, expired and revoked tokens', async () => {
    const mark = await watermark('policy_brief_share_access');

    expect(await shares.resolve('unknown-token-value')).toBeNull();
    const unknown = await accessRows(mark);
    expect(unknown).toEqual([{ workspaceId: null, fileId: null, briefId: null, shareId: null, outcome: 'denied-unknown' }]);

    const expiring = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 7,
    });
    clock = expiring.expiresAt;
    expect(await shares.resolve(expiring.token)).toBeNull();
    const expired = await accessRows(mark);
    expect(expired[1]).toEqual({
      workspaceId, fileId, briefId: parentBriefId, shareId: expiring.shareId, outcome: 'denied-expired',
    });

    const revoked = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 30,
    });
    await shares.revoke(actor('owner'), revoked.shareId, 'Published in error');
    expect(await shares.resolve(revoked.token)).toBeNull();
    const afterRevoke = await accessRows(mark);
    expect(afterRevoke[2]).toEqual({
      workspaceId, fileId, briefId: parentBriefId, shareId: revoked.shareId, outcome: 'denied-revoked',
    });
  });

  it('freezes a sanitized snapshot with only public https references', async () => {
    const published = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 7,
    });
    const resolved = await shares.resolve(published.token);
    expect(resolved).not.toBeNull();
    const frozen = resolved?.snapshot ?? {};
    expect(frozen['title']).toBe('Housing brief');
    expect(frozen['language']).toBe('en');
    expect(frozen['asOf']).toBe(new Date(base).toISOString());
    expect(frozen).not.toHaveProperty('notes');
    expect(frozen).not.toHaveProperty('memberships');
    const references = frozen['references'] as { number: number; source: Record<string, unknown> }[];
    expect(references).toHaveLength(2);
    expect(references[0]).toMatchObject({
      number: 1, provenance: 'sourced',
      source: {
        source: 'statute', sourceId: 'acts-en-1002', revisionId: 'rev-2026-01',
        revisionBasis: 'metadata-fingerprint-v1', language: 'en',
        citation: 'Canada Housing Act, s. 4',
        sourceUrl: publicSource.officialUrl, officialUrl: publicSource.officialUrl,
        attribution: attributionFor(STATUTES_CANADA),
        excerpt: statuteExcerpt,
        anchors: [{ kind: 'statute-section', sourceId: 'acts-en-1002', section: '4', start: 0,
          end: statuteExcerpt.length }],
      },
    });
    const reference = references[0]?.source ?? {};
    const policy = policyFor('statutes-canada');
    expect(policy).toEqual(STATUTES_CANADA);
    expect(policy?.id).toBe('statutes-canada');
    const rights = reference['rightsSnapshot'] as Record<string, unknown>;
    expect(rights).toEqual({
      corpusId: STATUTES_CANADA.id,
      redistribution: 'open',
      attribution: attributionFor(STATUTES_CANADA),
      licenceUrl: STATUTES_CANADA.licenceUrl,
      officialSourceUrl: publicSource.officialUrl,
      conditions: STATUTES_CANADA.conditions,
      asOf: new Date(base).toISOString(),
      excerptMaxChars: Math.min(STATUTES_CANADA.excerptMaxChars, 4000),
      notices: [
        'This is not an official version of the law.',
        'Exercise due diligence in ensuring the accuracy of the materials reproduced.',
      ],
      excerptProvenance: 'licensed-source-excerpt',
    });
    expect((reference['excerpt'] as string).length).toBeLessThanOrEqual(rights['excerptMaxChars'] as number);
    expect(reference['attribution']).toBe(attributionFor(STATUTES_CANADA));
    expect(rights).not.toHaveProperty('excerpt');
    expect(references[1]).toMatchObject({
      number: 7,
      source: { sourceId: 'statute:forged-open-policy', rightsSnapshot: {
        corpusId: null, redistribution: 'unknown', attribution: null, licenceUrl: null, excerptMaxChars: 0,
      } },
    });
    expect(references[1]?.source).not.toHaveProperty('excerpt');
    expect(reference).not.toHaveProperty('author');
    expect(reference).not.toHaveProperty('savedAt');
    expect(reference).not.toHaveProperty('watchId');
    const persisted = await database.prepare(`SELECT snapshot_json AS snapshotJson FROM policy_brief_share
      WHERE workspace_id = ? AND id = ?`).bind(workspaceId, published.shareId)
      .first<{ snapshotJson: string }>();
    expect(JSON.parse(persisted?.snapshotJson ?? '{}')).toEqual(frozen);

    expect(frozen['provisionChecks']).toEqual([{
      provenance: 'sourced', citation: 'Canada Housing Act, s. 4',
      sourceUrl: 'https://laws-lois.justice.gc.ca/eng/acts/h-1/', language: 'en',
      sourceAsOf: '2026-01-08T00:00:00.000Z', checkedAt: '2026-01-08T00:00:00.000Z',
    }]);

    const skeleton = frozen['skeleton'] as { sections: { heading: string; bullets: Record<string, unknown>[] }[] };
    expect(skeleton.sections).toEqual([]);

    const text = JSON.stringify(frozen);
    expect(text).not.toContain('Internal analysis only');
    expect(text).not.toContain('A public-cited source summary.');
    expect(text).not.toContain('Member Name');
    expect(text).not.toContain('Internal note citation');
    expect(text).not.toContain('http://');
    expect(text).not.toContain('user:secret@');
    expect(text).not.toContain('statute:insecure');
    expect(text).not.toContain('statute:credentialed');
    expect(text).not.toContain('statute:localhost');
    expect(text).not.toContain('statute:private-ip');
    expect(text).not.toContain('Forged attribution');
    expect(text).not.toContain('attacker.example');
    expect(text).not.toContain('workspace-secret');
    expect(text).not.toContain('file-secret');
    expect(text).not.toContain('brief-secret');
    expect(text).not.toContain('user-secret');
    expect(text).not.toContain('watch-1');
    expect(text).not.toContain('row-1');
  });

  it('keeps Gazette, Hansard, committee and unmapped statute snapshots citation-only externally', async () => {
    type BriefSourceIdentity = Parameters<typeof policyBriefSourceKey>[0];
    type BriefSourceFixture = BriefSourceIdentity & { chamber?: 'house' | 'senate' };
    const hansardId = hansardSpeechId('en', '45-1-109', '13463397');
    const gazetteKey = { part: 'II' as const, language: 'en' as const,
      issueDate: '2026-04-22', volume: 160, issueNumber: 8 };
    const statute: BriefSourceFixture = { ...publicSource, excerpt: 'Open statute passage.', anchors: [{
      kind: 'statute-section', sourceId: 'acts-en-1002', section: '4', start: 0, end: 21,
    }] };
    const hansard: BriefSourceFixture = {
      source: 'hansard', sourceId: hansardId, revisionId: 'hansard-rev-1', revisionBasis: 'source-native-revision-id',
      language: 'en', chamber: 'house', citation: 'House of Commons Debates', title: 'Speaker intervention',
      officialUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-109',
      sourceUrl: 'https://www.ourcommons.ca/DocumentViewer/en/45-1/house/sitting-109',
      excerpt: 'A short Hansard passage.', anchors: [{ kind: 'hansard-intervention', sourceId: hansardId, start: 0, end: 25 }],
    };
    const gazetteId = gazetteRecordId(gazetteKey, 'sor-2026-123');
    const gazette: BriefSourceFixture = {
      source: 'gazette', sourceId: gazetteId, revisionId: 'gazette-rev-1', revisionBasis: 'metadata-fingerprint-v1',
      language: 'en', citation: 'Canada Gazette, Part II', title: 'Regulations', kind: 'instrument',
      officialUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors123-eng.html',
      sourceUrl: 'https://gazette.gc.ca/rp-pr/p2/2026/2026-04-22/html/sor-dors123-eng.html',
      excerpt: 'Gazette body must not leave the snapshot.', gazette: {
        part: 'II', kind: 'added', publicationDate: '2026-04-22', observedAt: '2026-12-01T00:00:00Z',
      },
    };
    const committee: BriefSourceFixture = {
      source: 'committee', sourceId: 'committee:house-envi-study-1:en', revisionId: 'committee-rev-1',
      revisionBasis: 'source-native-revision-id', language: 'en', citation: 'ENVI Study Activity',
      title: 'Committee evidence', kind: 'evidence',
      officialUrl: 'https://www.ourcommons.ca/Committees/en/ENVI/StudyActivity?studyActivityId=1',
      sourceUrl: 'https://www.ourcommons.ca/Committees/en/ENVI/StudyActivity?studyActivityId=1',
      excerpt: 'Unconfirmed committee text must not leave the snapshot.',
    };
    const ontario: BriefSourceFixture = {
      ...statute, sourceId: 'ontario:statute:90h08',
      sourceUrl: 'https://www.ontario.ca/laws/statute/90h08', officialUrl: 'https://www.ontario.ca/laws/statute/90h08',
      anchors: [{ kind: 'statute-section', sourceId: 'ontario:statute:90h08', section: '1', start: 0, end: 20 }],
    };
    const unmapped: BriefSourceFixture = {
      ...statute, sourceId: 'unmapped-statute-42',
      anchors: [{ kind: 'statute-section', sourceId: 'unmapped-statute-42', section: '1', start: 0, end: 20 }],
    };
    const sources: BriefSourceFixture[] = [statute, hansard, gazette, committee, ontario, unmapped];
    const id = '22222222-2222-4222-8222-222222222222';
    await insertBrief(id, 'Rights family brief', {
      references: sources.map((source, index) => ({ number: index + 1, source })),
      notes: [{ note: { body: 'Private selected note must not leave.', author: 'Member', citation: null, sourceUrl: null } }],
      skeleton: { sections: [{ heading: 'Sources', bullets: sources.map((source, index) => ({
        text: `Quoted body for reference ${index + 1}.`, sourceKey: policyBriefSourceKey(source), reference: index + 1,
      })) }] },
    });

    const published = await shares.publish(actor('owner'), {
      fileId, briefId: id, audience: 'external', lifetimeDays: 7,
    });
    const result = await shares.resolve(published.token);
    const refs = result?.snapshot['references'] as { number: number; source: Record<string, unknown> }[];
    expect(refs).toHaveLength(6);
    expect(refs[0]?.source['rightsSnapshot']).toMatchObject({
      corpusId: STATUTES_CANADA.id, redistribution: 'open', excerptMaxChars: STATUTES_CANADA.excerptMaxChars,
      attribution: attributionFor(STATUTES_CANADA), asOf: new Date(base).toISOString(),
      officialSourceUrl: statute.officialUrl, conditions: STATUTES_CANADA.conditions,
    });
    expect(refs[0]?.source['excerpt']).toBe('Open statute passage.');
    expect(refs[1]?.source['rightsSnapshot']).toMatchObject({
      corpusId: HANSARD_FEDERAL.id, redistribution: 'cite-only', attribution: attributionFor(HANSARD_FEDERAL),
      licenceUrl: HANSARD_FEDERAL.licenceUrl, conditions: HANSARD_FEDERAL.conditions,
      officialSourceUrl: hansard.officialUrl, asOf: new Date(base).toISOString(),
    });
    expect(refs[2]?.source['rightsSnapshot']).toMatchObject({
      corpusId: CANADA_GAZETTE.id, redistribution: 'metadata-only',
      attribution: attributionFor(CANADA_GAZETTE), licenceUrl: CANADA_GAZETTE.licenceUrl,
      officialSourceUrl: gazette.officialUrl, asOf: new Date(base).toISOString(),
    });
    expect(refs[1]?.source).not.toHaveProperty('excerpt');
    for (const reference of refs.slice(1)) {
      expect(reference.source).not.toHaveProperty('excerpt');
      expect(reference.source['rightsSnapshot']).not.toHaveProperty('excerpt');
    }
    expect(refs[3]?.source['rightsSnapshot']).toMatchObject({ corpusId: null, redistribution: 'unknown', excerptMaxChars: 0 });
    expect(refs[4]?.source['rightsSnapshot']).toMatchObject({ corpusId: null, redistribution: 'unknown', excerptMaxChars: 0 });
    expect(refs[5]?.source['rightsSnapshot']).toMatchObject({ corpusId: null, redistribution: 'unknown', excerptMaxChars: 0 });
    expect(result?.snapshot).not.toHaveProperty('notes');
    const skeleton = result?.snapshot['skeleton'] as { sections: { bullets: Record<string, unknown>[] }[] };
    expect(skeleton.sections.flatMap(section => section.bullets)).toEqual([]);
    expect(JSON.stringify(result?.snapshot)).not.toContain('Quoted body for reference');
    expect(JSON.stringify(result?.snapshot)).not.toContain('Private selected note');
    expect(JSON.stringify(result?.snapshot)).not.toContain('Gazette body must not leave');
    expect(JSON.stringify(result?.snapshot)).not.toContain('A short Hansard passage');
    expect(JSON.stringify(result?.snapshot)).not.toContain('Unconfirmed committee text');

    const internalPublished = await shares.publish(actor('owner'), {
      fileId, briefId: id, audience: 'internal', lifetimeDays: 7,
    });
    const internal = await shares.resolve(internalPublished.token, { userId: 'member' });
    const internalRefs = internal?.snapshot['references'] as { number: number; source: Record<string, unknown> }[];
    expect(internalRefs[0]?.source['rightsSnapshot']).toMatchObject({
      corpusId: STATUTES_CANADA.id, redistribution: 'open', attribution: attributionFor(STATUTES_CANADA),
      excerptProvenance: 'licensed-source-excerpt', asOf: new Date(base).toISOString(),
    });
    expect(internalRefs[0]?.source['excerpt']).toBe('Open statute passage.');
    expect(internalRefs[1]?.source['rightsSnapshot']).toMatchObject({
      corpusId: HANSARD_FEDERAL.id, redistribution: 'cite-only', attribution: attributionFor(HANSARD_FEDERAL),
      excerptMaxChars: HANSARD_FEDERAL.excerptMaxChars,
    });
    expect(internalRefs[1]?.source).not.toHaveProperty('excerpt');
    expect(internalRefs[1]?.source).not.toHaveProperty('anchors');
    for (const reference of internalRefs.slice(2)) {
      expect(reference.source).not.toHaveProperty('excerpt');
      expect(reference.source['rightsSnapshot']).not.toHaveProperty('excerpt');
    }
    expect(internal?.snapshot['notes']).toMatchObject([{ body: 'Private selected note must not leave.', provenance: 'note-derived' }]);
    const internalSkeleton = internal?.snapshot['skeleton'] as {
      sections: { provenance?: unknown; bullets: Record<string, unknown>[] }[];
    };
    expect(internalSkeleton.sections.flatMap(section => section.bullets).map(bullet => bullet['reference']))
      .toEqual([1]);
    expect(internalSkeleton.sections[0]?.['provenance']).toBe('mixed');
    expect(internalSkeleton.sections.flatMap(section => section.bullets).every(bullet => bullet['provenance'] === 'mixed'))
      .toBe(true);
  });

  it('labels internal skeletons mixed with selected notes and sourced only without notes', async () => {
    const noteBody = 'The Department plans to phase the obligation over three years, giving far-flung communities a later start.';
    const paraphrasedBullet = 'A staged rollout gives remote communities extra preparation time.';
    const stored = {
      references: [{ number: 1, source: publicSource }],
      notes: [{ note: { id: 'note-provenance', author: 'Member', body: noteBody, citation: null, sourceUrl: null },
        reference: null }],
      skeleton: { sections: [{ heading: 'Implementation', bullets: [{
        text: paraphrasedBullet, sourceKey: publicSourceKey, reference: 1,
      }] }] },
    };

    const withNotes = await publishSnapshot(stored, 'internal');
    const mixed = withNotes.snapshot['skeleton'] as {
      sections: { provenance: string; bullets: { text: string; reference: number; provenance: string }[] }[];
    };
    expect(mixed.sections).toEqual([{
      heading: 'Cited sources', provenance: 'mixed',
      bullets: [{ text: paraphrasedBullet, reference: 1, provenance: 'mixed' }],
    }]);
    expect(withNotes.snapshot['notes']).toMatchObject([{ body: noteBody, provenance: 'note-derived' }]);

    const withoutNotes = await publishSnapshot({ ...stored, notes: [] }, 'internal');
    const sourced = withoutNotes.snapshot['skeleton'] as {
      sections: { provenance: string; bullets: { text: string; reference: number; provenance: string }[] }[];
    };
    expect(sourced.sections).toEqual([{
      heading: 'Cited sources', provenance: 'sourced',
      bullets: [{ text: paraphrasedBullet, reference: 1, provenance: 'sourced' }],
    }]);
  });

  it('omits over-limit, unanchored and inconsistent statute excerpts without rewriting spans', async () => {
    const tooLong = 'B'.repeat(STATUTES_CANADA.excerptMaxChars + 1);
    const shortExcerpt = 'A source-provided passage.';
    const missingLink = { ...publicSource, sourceUrl: null, officialUrl: null };
    const { snapshot: frozen } = await publishSnapshot({
      references: [
        { number: 1, source: { ...publicSource, excerpt: tooLong, anchors: [{ kind: 'statute-section',
          sourceId: publicSource.sourceId, section: '4', start: 5, end: 5 + tooLong.length }] } },
        { number: 2, source: { ...publicSource, excerpt: shortExcerpt, anchors: [{ kind: 'statute-section',
          sourceId: publicSource.sourceId, section: '4', start: 5, end: 5 + shortExcerpt.length - 1 }] } },
        { number: 3, source: { ...publicSource, excerpt: shortExcerpt, anchors: null } },
        { number: 4, source: missingLink },
      ],
      notes: [], skeleton: { sections: [] },
    });
    const references = frozen['references'] as { number: number; source: Record<string, unknown> }[];
    expect(references).toHaveLength(3);
    for (const reference of references) {
      expect(reference.source).not.toHaveProperty('excerpt');
      expect(reference.source).not.toHaveProperty('anchors');
    }
    expect(references[0]?.source['rightsSnapshot']).toMatchObject({
      corpusId: STATUTES_CANADA.id, redistribution: 'open', excerptMaxChars: 4000,
    });
    expect(JSON.stringify(frozen)).not.toContain(tooLong);
    expect(JSON.stringify(frozen)).not.toContain(shortExcerpt);
  });

  it('fails closed when the trusted statute policy lacks required fields or text permission', async () => {
    const policy = policyFor(STATUTES_CANADA.id);
    expect(policy).toBeDefined();
    if (!policy) throw new Error('statutes-canada trusted policy missing');
    const policies = [
      { ...policy, attribution: '' },
      { ...policy, licenceUrl: 'http://invalid.example/licence' },
      { ...policy, conditions: [] },
      { ...policy, conditions: [policy.conditions[0]!] },
      { ...policy, allowFullText: false },
      { ...policy, redistribution: 'cite-only' as const },
    ];
    try {
      for (const incomplete of policies) {
        POLICIES_BY_ID.set(policy.id, incomplete);
        const { snapshot: frozen } = await publishSnapshot({
          references: [{ number: 1, source: publicSource }], notes: [], skeleton: { sections: [] },
        });
        const source = (frozen['references'] as { source: Record<string, unknown> }[])[0]?.source ?? {};
        expect(source).not.toHaveProperty('excerpt');
        expect(source['rightsSnapshot']).not.toHaveProperty('excerpt');
      }
    } finally {
      POLICIES_BY_ID.set(policy.id, policy);
    }
  });

  it('labels selected internal notes and withholds their content from unauthorized or revoked shares', async () => {
    const published = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });

    const resolved = await shares.resolve(published.token, { userId: 'member' });
    expect(resolved?.snapshot['notes']).toEqual([{
      body: 'Internal analysis only', author: 'Member Name', citation: 'Internal note citation',
      sourceUrl: null, provenance: 'note-derived',
    }]);
    const references = resolved?.snapshot['references'] as { source: Record<string, unknown> }[];
    expect(references[0]?.source['rightsSnapshot']).toMatchObject({
      corpusId: STATUTES_CANADA.id, redistribution: 'open',
      attribution: attributionFor(STATUTES_CANADA),
      officialSourceUrl: publicSource.officialUrl,
      conditions: STATUTES_CANADA.conditions,
      asOf: new Date(base).toISOString(),
      excerptMaxChars: 4000,
      excerptProvenance: 'licensed-source-excerpt',
    });
    expect(references[0]?.source['excerpt']).toBe(statuteExcerpt);
    expect(references[0]?.source['rightsSnapshot']).not.toHaveProperty('excerpt');
    const skeleton = resolved?.snapshot['skeleton'] as {
      sections: { provenance?: unknown; bullets: Record<string, unknown>[] }[];
    };
    expect(skeleton.sections.flatMap(section => section.bullets)).toEqual([
      { text: 'A public-cited source summary.', reference: 1, provenance: 'mixed' },
    ]);
    expect(skeleton.sections[0]?.['provenance']).toBe('mixed');
    const internalText = JSON.stringify(resolved?.snapshot);
    expect(internalText).not.toContain('note-1');
    expect(internalText).not.toContain('http://');
    expect(internalText).not.toContain('workspace-secret');
    expect(internalText).not.toContain('file-secret');
    expect(internalText).not.toContain('brief-secret');
    expect(internalText).not.toContain('user-secret');
    expect(await shares.resolve(published.token, { userId: 'outsider' })).toBeNull();

    await shares.revoke(actor('owner'), published.shareId, 'Published in error');
    expect(await shares.resolve(published.token, { userId: 'member' })).toBeNull();
  });

  it('stores only a 64-hex token hash and never lists token material', async () => {
    const published = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    const row = await database.prepare('SELECT * FROM policy_brief_share WHERE workspace_id = ? AND id = ?')
      .bind(workspaceId, published.shareId).first<Record<string, unknown>>();
    expect(row?.['token_hash']).toMatch(/^[a-f0-9]{64}$/u);
    expect(row?.['token_hash']).not.toBe(published.token);
    expect(JSON.stringify(row)).not.toContain(published.token);

    const listed = await shares.list(actor('viewer'), { fileId, briefId: parentBriefId });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: published.shareId, audience: 'internal', createdAt: base, expiresAt: base + 7 * dayMs,
      revokedAt: null, correctionState: 'current', supersededAt: null, reissuedFromShareId: null, version: 1,
    });
    const keys = Object.keys(listed[0] ?? {});
    expect(keys).not.toContain('token');
    expect(keys).not.toContain('token_hash');
    expect(keys).not.toContain('tokenHash');
    expect(JSON.stringify(listed)).not.toContain(published.token);
    expect(JSON.stringify(listed)).not.toContain(row?.['token_hash'] as string);
  });

  it('creates a revision from the parent snapshot without rewriting it', async () => {
    const before = await database.prepare(`SELECT snapshot_json AS snapshotJson, copy_text AS copyText
      FROM policy_file_saved_brief WHERE workspace_id = ? AND file_id = ? AND id = ?`)
      .bind(workspaceId, fileId, parentBriefId).first<{ snapshotJson: string; copyText: string }>();

    const revision = await shares.createRevision(actor('owner'), {
      fileId, briefId: parentBriefId, reason: 'Correct the citation',
    });
    expect(revision.parentBriefId).toBe(parentBriefId);
    expect(revision.briefId).not.toBe(parentBriefId);

    const child = await database.prepare(`SELECT snapshot_json AS snapshotJson, copy_text AS copyText
      FROM policy_file_saved_brief WHERE workspace_id = ? AND file_id = ? AND id = ?`)
      .bind(workspaceId, fileId, revision.briefId).first<{ snapshotJson: string; copyText: string }>();
    expect(child?.snapshotJson).toBe(before?.snapshotJson);
    expect(child?.copyText).toBe(before?.copyText);

    const after = await database.prepare(`SELECT snapshot_json AS snapshotJson, copy_text AS copyText
      FROM policy_file_saved_brief WHERE workspace_id = ? AND file_id = ? AND id = ?`)
      .bind(workspaceId, fileId, parentBriefId).first<{ snapshotJson: string; copyText: string }>();
    expect(after?.snapshotJson).toBe(before?.snapshotJson);
    expect(after?.copyText).toBe(before?.copyText);

    const lineage = await database.prepare(`SELECT parent_brief_id AS parentBriefId, child_brief_id AS childBriefId,
        created_by AS createdBy FROM policy_brief_revision
      WHERE workspace_id = ? AND file_id = ? AND parent_brief_id = ? AND child_brief_id = ?`)
      .bind(workspaceId, fileId, parentBriefId, revision.briefId).first();
    expect(lineage).toMatchObject({ parentBriefId, childBriefId: revision.briefId, createdBy: 'owner' });
  });

  it('exposes superseded correction state on the old share', async () => {
    const published = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 7,
    });
    const result = await shares.setCorrection(actor('owner'), {
      shareId: published.shareId, state: 'superseded', reason: 'Source corrected upstream',
    });
    expect(result).toEqual({ shareId: published.shareId, state: 'superseded', changed: true });

    const notice = await shares.correctionNotice(published.token);
    expect(notice).toEqual({
      correctionState: 'superseded', supersededAt: base, expiresAt: published.expiresAt, revokedAt: null,
    });

    const resolved = await shares.resolve(published.token);
    expect(resolved?.correctionState).toBe('superseded');

    const repeat = await shares.setCorrection(actor('owner'), {
      shareId: published.shareId, state: 'superseded', reason: 'Source corrected upstream',
    });
    expect(repeat.changed).toBe(false);
  });

  it('derives correction-needed only from an attested Gazette citation frozen in this share', async () => {
    await useGazetteFixture('EXTERNAL_CORRECTION_DB');
    const exact = await publishSnapshot(gazetteSnapshot());
    const omitted = await publishSnapshot(gazetteSnapshot({
      ...gazetteOriginal, citation: 'Private citation', officialUrl: 'https://private.internal/old',
      sourceUrl: 'https://private.internal/old',
    }));
    expect(omitted.snapshot['references']).toEqual([]);
    expect(exact.snapshot['references']).toMatchObject([{
      source: {
        sourceId: gazetteOriginal.sourceId, language: gazetteOriginal.language,
        revisionId: gazetteOriginal.revisionId, revisionBasis: gazetteOriginal.revisionBasis,
        sourceEvent: gazetteOriginal.sourceEvent,
      },
    }]);

    const frenchSourceId = gazetteRecordId({ ...gazetteIssue, language: 'fr' }, 'sor-2026-123');
    const oldEvent = gazetteOriginal.sourceEvent;
    const nonmatches = [
      { ...gazetteOriginal, sourceEvent: { ...oldEvent, position: 3 } },
      { ...gazetteOriginal, sourceEvent: { ...oldEvent, nativeId: 'unrelated-native-id' } },
      { ...gazetteOriginal, sourceEvent: { ...oldEvent, metadataFingerprint: 'c'.repeat(64) } },
      { ...gazetteOriginal, sourceEvent: { ...oldEvent, eventKind: 'corrected' } },
      { ...gazetteOriginal, sourceId: gazetteRecordId(gazetteIssue, 'sor-2026-124') },
      { ...gazetteOriginal, revisionId: 'c'.repeat(64) },
      { ...gazetteOriginal, revisionBasis: 'legacy-opaque-gazette-key-metadata-fingerprint-v1' },
      { ...gazetteOriginal, sourceEvent: undefined },
      { ...gazetteOriginal, language: 'fr', sourceId: frenchSourceId,
        sourceEvent: { ...oldEvent, nativeId: frenchSourceId },
        officialUrl: gazetteUrl.replace('-eng.html', '-fra.html'), sourceUrl: gazetteUrl.replace('-eng.html', '-fra.html') },
    ];
    const otherShares = await Promise.all(nonmatches.map(source => publishSnapshot(gazetteSnapshot(source))));
    expect(otherShares.every(share => (share.snapshot['references'] as unknown[]).length === 1)).toBe(true);

    const frozenRow = () => database.prepare(`SELECT snapshot_json, correction_state, version FROM policy_brief_share
      WHERE workspace_id = ? AND id = ?`).bind(workspaceId, exact.published.shareId).first();
    const before = await frozenRow();
    expect(await shares.correctionNotice(exact.published.token)).toMatchObject({ correctionState: 'current' });

    const otherScopes = [
      { workspaceId, fileId: 'unrelated-brief-file' },
      { workspaceId: 'other-brief-workspace', fileId },
    ];
    await database.batch([
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id)
        VALUES ('other-owner-row', 'other-brief-workspace', 'owner', 'owner')`),
      ...otherScopes.map(scope => database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by)
        VALUES (?, ?, 'Unrelated brief file', 'owner')`).bind(scope.workspaceId, scope.fileId)),
    ]);
    const otherScopeShares = await Promise.all(otherScopes.map(scope => publishSnapshot(gazetteSnapshot(), 'external', scope)));

    await attestGazetteCorrection(exact.briefId);

    const resolved = await shares.resolve(exact.published.token);
    expect(resolved).toEqual({
      snapshot: exact.snapshot, correctionState: 'correction-needed', language: 'en', expiresAt: exact.published.expiresAt,
    });
    expect(await shares.correctionNotice(exact.published.token)).toEqual({
      correctionState: 'correction-needed', supersededAt: null, expiresAt: exact.published.expiresAt, revokedAt: null,
    });
    expect(await recipientView(exact.published.token)).toEqual({
      view: 'correction-needed', expiresAt: exact.published.expiresAt, supersededAt: null,
    });
    expect(await recipientView(omitted.published.token)).toMatchObject({
      view: 'external', snapshot: { references: [] },
    });
    expect(await shares.list(actor('viewer'), { fileId, briefId: exact.briefId })).toMatchObject([
      { id: exact.published.shareId, correctionState: 'correction-needed', reissuedFromShareId: null, version: 1 },
    ]);
    expect(await frozenRow()).toEqual(before);
    for (const privateText of ['Private Gazette excerpt', 'Internal analysis only', workspaceId, fileId,
      correctionProof, correctionReason, 'actorUserId', 'reissuedFromShareId']) {
      expect(JSON.stringify(resolved)).not.toContain(privateText);
    }
    for (const other of [omitted, ...otherShares, ...otherScopeShares]) {
      expect(await shares.resolve(other.published.token)).toMatchObject({ correctionState: 'current' });
    }

    const mark = await watermark('policy_brief_share_access');
    clock = exact.published.expiresAt;
    expect(await shares.resolve(exact.published.token)).toBeNull();
    expect(await shares.correctionNotice(exact.published.token))
      .toMatchObject({ correctionState: 'current', expiresAt: clock, revokedAt: null });
    expect(await recipientView(exact.published.token)).toEqual({ view: 'expired', expiresAt: clock });
    await shares.revoke(actor('owner'), exact.published.shareId, 'Withdraw expired link');
    expect(await shares.resolve(exact.published.token)).toBeNull();
    expect(await shares.correctionNotice(exact.published.token))
      .toMatchObject({ correctionState: 'current', expiresAt: clock, revokedAt: clock });
    expect(await recipientView(exact.published.token)).toEqual({ view: 'revoked' });
    expect((await accessRows(mark)).map(row => row.outcome)).toEqual([
      'denied-expired', 'denied-expired', 'denied-revoked', 'denied-revoked',
    ]);
    expect((await frozenRow())?.['snapshot_json']).toBe(before?.['snapshot_json']);
  });

  it('keeps explicit manual states and rechecks internal capability during an automatic correction read', async () => {
    await useGazetteFixture('INTERNAL_CORRECTION_DB');
    const { briefId, published } = await publishSnapshot(gazetteSnapshot(), 'internal');
    await attestGazetteCorrection(briefId);
    expect(await shares.correctionNotice(published.token)).toBeNull();
    expect(await shares.correctionNotice(published.token, { userId: 'other-workspace-member' })).toBeNull();
    expect(await shares.resolve(published.token, { userId: 'member' }))
      .toMatchObject({ correctionState: 'correction-needed' });

    await shares.setCorrection(actor('owner'), { shareId: published.shareId, state: 'superseded', reason: 'Manual decision' });
    expect(await shares.correctionNotice(published.token, { userId: 'member' }))
      .toMatchObject({ correctionState: 'superseded', supersededAt: base });
    expect(await shares.resolve(published.token, { userId: 'member' })).toMatchObject({ correctionState: 'superseded' });
    expect(await shares.list(actor('viewer'), { fileId, briefId })).toMatchObject([{ correctionState: 'superseded' }]);
    await shares.setCorrection(actor('owner'), { shareId: published.shareId, state: 'current', reason: 'Clear manual decision' });
    expect(await shares.correctionNotice(published.token, { userId: 'member' }))
      .toMatchObject({ correctionState: 'correction-needed' });

    const mark = await watermark('policy_brief_share_access');
    const capabilityRace = sharesWithRaceBeforeRead(query => query.includes('share.snapshot_json AS snapshotJson'), () =>
      database.prepare(`UPDATE workspace_feature_permission SET allowed = 0
        WHERE role_id = 'member' AND feature_id = 'workspace.read'`).run());
    expect(await capabilityRace.resolve(published.token, { userId: 'member' })).toBeNull();
    expect(await shares.correctionNotice(published.token, { userId: 'member' })).toBeNull();
    expect(await accessRows(mark)).toEqual([]);
  });

  it('issues exactly one same-audience replacement after an exact reviewed child and keeps the old link private', async () => {
    await useGazetteFixture('REISSUE_DB');
    const parent = await publishSnapshot(gazetteSnapshot());
    const briefId = await savedRevision(parent.briefId, gazetteSnapshot(gazetteCorrection));
    const key = { fileId, briefId };
    const originalShareId = parent.published.shareId;
    // Extra client fields do not control the replacement audience.
    const input = { ...key, originalShareId, lifetimeDays: 30, audience: 'internal', reviewReason: ' Reviewed exact correction ' };
    const before = await shareBytes(originalShareId);
    expect(await shares.listReissueOptions(actor('owner'), key)).toEqual([]);
    await attestGazetteCorrection(parent.briefId);
    expect(await shares.listReissueOptions(actor('owner'), key)).toEqual([
      { shareId: originalShareId, audience: 'external', expiresAt: parent.published.expiresAt, createdAt: base },
    ]);
    expect(await shares.listReissueOptions(actor('viewer'), key)).toEqual([]);
    expect(await shares.listReissueOptions(actor('member'), key)).toEqual([]);
    await expect(shares.reissue(actor('member'), input)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(shares.publish(actor('owner'), { fileId, briefId: parent.briefId, audience: 'external', lifetimeDays: 7 }))
      .rejects.toMatchObject({ code: 'already-submitted' });

    const mark = await watermark('policy_brief_share_audit');
    clock += 60_000;
    const results = await Promise.allSettled([shares.reissue(actor('owner'), input), shares.reissue(actor('owner'), input)]);
    const created = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    expect(created).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toMatchObject([
      { reason: { code: 'already-submitted' } },
    ]);
    const [replacement] = created;
    if (!replacement) throw new Error('Expected one issued replacement');
    expect(replacement).toMatchObject({ expiresAt: clock + 30 * dayMs, token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/u) });
    expect(replacement.token).not.toBe(parent.published.token);
    expect(await shares.listReissueOptions(actor('owner'), key)).toEqual([]);
    expect(await shareBytes(originalShareId)).toEqual({ ...before, correction_state: 'superseded' });
    expect(await shares.correctionNotice(parent.published.token)).toEqual({
      correctionState: 'superseded', supersededAt: clock, expiresAt: parent.published.expiresAt, revokedAt: null,
    });
    expect(await recipientView(parent.published.token)).toEqual({
      view: 'superseded', expiresAt: parent.published.expiresAt, supersededAt: null,
    });
    const view = await recipientView(replacement.token);
    expect(view).toMatchObject({
      view: 'external', snapshot: { references: [{ source: { citation: gazetteCorrection.citation } }] },
    });
    for (const secret of ['Internal analysis only', 'Private Gazette excerpt', correctionProof, input.reviewReason.trim(),
      originalShareId, replacement.shareId, replacement.token]) {
      expect(JSON.stringify(view)).not.toContain(secret);
    }
    expect(await shares.list(actor('viewer'), key)).toMatchObject([
      { id: replacement.shareId, audience: 'external', reissuedFromShareId: originalShareId },
    ]);
    expect(await shareBytes(replacement.shareId)).toMatchObject({ token_hash: expect.stringMatching(/^[a-f0-9]{64}$/u) });
    expect(JSON.stringify(await shareBytes(replacement.shareId))).not.toContain(replacement.token);
    const { results: audit } = await database.prepare(`SELECT action, share_id, brief_id, actor_user_id, reason
      FROM policy_brief_share_audit WHERE rowid > ? ORDER BY rowid`).bind(mark).all();
    expect(audit).toEqual([
      { action: 'share.published', share_id: replacement.shareId, brief_id: briefId,
        actor_user_id: 'owner', reason: input.reviewReason.trim() },
      { action: 'correction.changed', share_id: originalShareId, brief_id: parent.briefId,
        actor_user_id: 'owner', reason: input.reviewReason.trim() },
    ]);
    const ordinary = await shares.publish(actor('member'), { ...key, audience: 'internal', lifetimeDays: 7 });
    expect(await shares.resolve(ordinary.token)).toBeNull();
    expect(await shares.resolve(ordinary.token, { userId: 'member' })).toMatchObject({ correctionState: 'current' });
  });

  it('rejects replacement from stale or unrelated links and incomplete or sanitized-out correction evidence', async () => {
    await useGazetteFixture('REISSUE_REJECTION_DB');
    const parent = await publishSnapshot(gazetteSnapshot(), 'internal');
    const expiring = await shares.publish(actor('owner'), {
      fileId, briefId: parent.briefId, audience: 'internal', lifetimeDays: 7,
    });
    const omitted = await publishSnapshot(gazetteSnapshot({
      ...gazetteOriginal, officialUrl: 'https://private.internal/old', sourceUrl: 'https://private.internal/old',
    }));
    await attestGazetteCorrection(parent.briefId);

    const failures = [
      { parentId: parent.briefId, old: parent.published.shareId, snapshot: gazetteSnapshot(gazetteOriginal) },
      { parentId: parent.briefId, old: parent.published.shareId, snapshot: gazetteSnapshot({
        ...gazetteCorrection, officialUrl: 'https://private.internal/correction', sourceUrl: 'https://private.internal/correction',
      }) },
      { parentId: parent.briefId, old: parent.published.shareId, snapshot: gazetteSnapshot({
        ...gazetteCorrection, sourceEvent: { ...gazetteCorrection.sourceEvent, position: 3 },
      }) },
      { parentId: parent.briefId, old: parent.published.shareId, snapshot: {
        ...gazetteSnapshot(gazetteCorrection), references: [
          { number: 1, source: gazetteCorrection }, { number: 2, source: gazetteOriginal },
        ],
      } },
      { parentId: omitted.briefId, old: omitted.published.shareId, snapshot: gazetteSnapshot(gazetteCorrection) },
    ];
    const attempts = await Promise.all(failures.map(async failure => ({
      fileId, briefId: await savedRevision(failure.parentId, failure.snapshot),
      originalShareId: failure.old, lifetimeDays: 7, reviewReason: 'Incomplete review',
    })));
    for (const attempt of attempts) {
      expect(await shares.listReissueOptions(actor('owner'), attempt)).toEqual([]);
      await expect(shares.reissue(actor('owner'), attempt)).rejects.toMatchObject({ code: 'already-submitted' });
    }
    await expect(shares.publish(actor('owner'), { fileId, briefId: omitted.briefId, audience: 'external', lifetimeDays: 7 }))
      .rejects.toMatchObject({ code: 'already-submitted' });
    const correct = await savedRevision(parent.briefId, gazetteSnapshot(gazetteCorrection));
    const valid = { fileId, briefId: correct, originalShareId: expiring.shareId, lifetimeDays: 7, reviewReason: 'Reviewed' };
    await expect(shares.reissue(actor('other-workspace-member'), valid)).rejects.toMatchObject({ code: 'not-found' });
    const unrelatedBrief = { ...valid, briefId: parentBriefId };
    await expect(shares.reissue(actor('owner'), unrelatedBrief)).rejects.toMatchObject({ code: 'not-found' });
    const grandchild = await savedRevision(correct, gazetteSnapshot(gazetteCorrection));
    await expect(shares.reissue(actor('owner'), { ...valid, briefId: grandchild }))
      .rejects.toMatchObject({ code: 'not-found' });
    const otherScope = { workspaceId: 'other-brief-workspace', fileId };
    await database.batch([
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title)
        VALUES (?, ?, 'Other workspace file')`).bind(otherScope.workspaceId, fileId),
      database.prepare(`UPDATE workspace_member SET role_id = 'owner' WHERE workspace_id = ?
        AND user_id = 'other-workspace-member'`).bind(otherScope.workspaceId),
    ]);
    const crossScope = { ...valid, briefId: await savedRevision(parent.briefId, gazetteSnapshot(gazetteCorrection), otherScope) };
    const otherOwner = { ...otherScope, userId: 'other-workspace-member' };
    expect(await shares.listReissueOptions(otherOwner, crossScope)).toEqual([]);
    await expect(shares.reissue(otherOwner, crossScope)).rejects.toMatchObject({ code: 'not-found' });
    await expect(shares.reissue(actor('owner'), { ...valid, lifetimeDays: 8 })).rejects.toMatchObject({ code: 'invalid' });
    await shares.revoke(actor('owner'), parent.published.shareId, 'Withdrawn');
    await expect(shares.reissue(actor('owner'), { ...valid, originalShareId: parent.published.shareId }))
      .rejects.toMatchObject({ code: 'already-submitted' });
    clock = expiring.expiresAt;
    await expect(shares.reissue(actor('owner'), valid)).rejects.toMatchObject({ code: 'already-submitted' });
    expect(await shares.listReissueOptions(actor('owner'), valid)).toEqual([]);
    expect(await shares.list(actor('owner'), valid)).toEqual([]);
  });

  it('rechecks rights and revocation at the write and rolls back both shares when the old-link audit fails', async () => {
    await useGazetteFixture('REISSUE_RACE_DB');
    const parent = await publishSnapshot(gazetteSnapshot(), 'internal');
    const withdrawing = await shares.publish(actor('member'), {
      fileId, briefId: parent.briefId, lifetimeDays: 7, audience: 'internal',
    });
    const key = { fileId, briefId: await savedRevision(parent.briefId, gazetteSnapshot(gazetteCorrection)) };
    const input = { ...key, originalShareId: parent.published.shareId, lifetimeDays: 7, reviewReason: 'Approved' };
    const publishRace = sharesWithRaceBeforeBatch(() => attestGazetteCorrection(parent.briefId));
    const mark = await watermark('policy_brief_share_audit');
    await expect(publishRace.publish(actor('owner'), {
      fileId, briefId: parent.briefId, audience: 'internal', lifetimeDays: 7,
    })).rejects.toMatchObject({ code: 'already-submitted' });
    expect(await watermark('policy_brief_share_audit')).toBe(mark);
    const publisherRace = sharesWithRaceBeforeBatch(() => database.prepare(`INSERT INTO workspace_feature_permission(
        id, workspace_id, role_id, feature_id, allowed)
      VALUES ('publish-denial', ?, 'member', 'workspace.brief.publish.internal', 0)`).bind(workspaceId).run());
    await expect(publisherRace.reissue(actor('member'), input)).rejects.toMatchObject({ code: 'forbidden' });
    expect(await watermark('policy_brief_share_audit')).toBe(mark);

    await database.prepare(`CREATE TRIGGER fixture_fail_replacement_audit
      BEFORE INSERT ON policy_brief_share_audit
      WHEN NEW.action = 'correction.changed' AND NEW.reason = 'Approved'
      BEGIN SELECT RAISE(ABORT, 'fixture failed old-link audit'); END`).run();
    const before = await shareBytes(input.originalShareId);
    await expect(shares.reissue(actor('owner'), input)).rejects.toThrow(/fixture failed old-link audit/u);
    expect(await shareBytes(input.originalShareId)).toEqual(before);
    expect(await shares.list(actor('owner'), key)).toEqual([]);
    expect(await watermark('policy_brief_share_audit')).toBe(mark);

    const revokedRace = sharesWithRaceBeforeBatch(() => shares.revoke(actor('owner'), withdrawing.shareId, 'Concurrent withdrawal'));
    await expect(revokedRace.reissue(actor('owner'), { ...input, originalShareId: withdrawing.shareId }))
      .rejects.toMatchObject({ code: 'already-submitted' });
    expect(await shares.list(actor('owner'), key)).toEqual([]);
    expect(await shares.resolve(withdrawing.token, { userId: 'owner' })).toBeNull();
    expect(await watermark('policy_brief_share_audit')).toBe(mark + 1);

    const replacement = await shares.reissue(actor('owner'), { ...input, reviewReason: 'Approved after retry' });
    expect(await shares.classify(replacement.token)).toBe('internal');
    expect(await shares.resolve(replacement.token)).toBeNull();
    expect(await shares.resolve(replacement.token, { userId: 'member' })).toMatchObject({
      correctionState: 'current', snapshot: { notes: [{ body: 'Internal analysis only' }] },
    });
  });

  it('writes audit rows for publish, revoke, revision and correction', async () => {
    const mark = await watermark('policy_brief_share_audit');
    const first = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    await shares.revoke(actor('owner'), first.shareId, 'Published in error');
    const second = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'external', lifetimeDays: 30,
    });
    await shares.setCorrection(actor('owner'), {
      shareId: second.shareId, state: 'correction-needed', reason: 'Citation needs a fix',
    });
    await shares.createRevision(actor('owner'), { fileId, briefId: parentBriefId, reason: 'Refresh from corrected source' });

    const { results } = await database.prepare(`SELECT action, actor_user_id AS actor, reason, share_id AS shareId
      FROM policy_brief_share_audit WHERE rowid > ? ORDER BY rowid`).bind(mark)
      .all<{ action: string; actor: string; reason: string; shareId: string | null }>();
    expect(results.map(row => row.action)).toEqual([
      'share.published', 'share.revoked', 'share.published', 'correction.changed', 'revision.created',
    ]);
    expect(results.every(row => row.actor === 'owner' && row.reason.trim().length > 0)).toBe(true);
    expect(results[0]?.shareId).toBe(first.shareId);
    expect(results[1]?.shareId).toBe(first.shareId);
    expect(results[3]?.shareId).toBe(second.shareId);
    expect(results[4]?.shareId).toBeNull();
  });

  it('keeps access, lineage and audit rows append-only without blocking a workspace delete', async () => {
    const published = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    await shares.resolve(published.token, { userId: 'member' });
    await shares.createRevision(actor('owner'), { fileId, briefId: parentBriefId, reason: 'Keep lineage' });

    await expect(database.prepare('DELETE FROM policy_brief_share_access').run())
      .rejects.toThrow(/append-only/u);
    await expect(database.prepare("UPDATE policy_brief_share_access SET outcome = 'view'").run())
      .rejects.toThrow(/append-only/u);
    await expect(database.prepare('DELETE FROM policy_brief_revision').run())
      .rejects.toThrow(/append-only/u);
    await expect(database.prepare("UPDATE policy_brief_share_audit SET reason = 'rewritten'").run())
      .rejects.toThrow(/append-only/u);
    await expect(database.prepare('DELETE FROM policy_brief_share_audit').run())
      .rejects.toThrow(/append-only/u);

    // Append-only history must not make the workspace undeletable.
    await expect(database.prepare('DELETE FROM workspace WHERE id = ?').bind(workspaceId).run())
      .resolves.toBeDefined();
  });

  it('surfaces access-log and audit write failures as errors', async () => {
    const failingOn = (target: D1Database, marker: string) => new Proxy(target, {
      get(object, property, receiver) {
        if (property === 'prepare') {
          return (sql: string) => {
            if (sql.includes(marker)) throw new Error('simulated D1 write failure');
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(object, property, receiver) as unknown;
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as D1Database;

    const auditFailure = createPolicyBriefShares(failingOn(database, 'policy_brief_share_audit'), { now: () => clock });
    await expect(auditFailure.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    })).rejects.toThrow('simulated D1 write failure');
    const published = await database.prepare(`SELECT count(*) AS count FROM policy_brief_share
      WHERE workspace_id = ? AND file_id = ? AND brief_id = ?`)
      .bind(workspaceId, fileId, parentBriefId).first<{ count: number }>();
    expect(published?.count).toBe(0);

    const share = await shares.publish(actor('owner'), {
      fileId, briefId: parentBriefId, audience: 'internal', lifetimeDays: 7,
    });
    const accessFailure = createPolicyBriefShares(failingOn(database, 'policy_brief_share_access'), { now: () => clock });
    await expect(accessFailure.resolve(share.token, { userId: 'owner' })).rejects.toThrow('simulated D1 write failure');
    await expect(shares.resolve(share.token, { userId: 'owner' })).resolves.not.toBeNull();
  });
});
