import { auth } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { appEnv } from '../services/home/app/env.server';
import { workspaceAuthMiddleware, workspaceScopeMiddleware } from '../services/home/app/middleware.server';
import { listPolicyFileHistoryPage } from '../services/home/app/policy-file-history.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import WorkspaceHome, { loader } from '../services/home/app/routes/workspace-home';
import { createPolicyFileEventStore, type PolicyFileEventInput, type PolicyFileEventMatchOrigin } from '../src/web/policy-file-events.server';
import type { WorkspaceInbox, WorkspaceInboxFile } from '../src/web/workspace-inbox.server';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const origin = 'https://civic.example';
const workspaceId = 'digest-home';
const otherWorkspaceId = 'other-tenant';
const fileId = 'a-fiscal';
const unknownFileId = 'z-bounded';
const revisionId = 'digest-criteria';
const sourceUrl = 'https://SOURCE.example:443/notice?edition=fr&revision=3#text';
const eventPayload = 'Raw source payload is not part of digest loader data.';

type DigestData = { digestPreview: NonNullable<WorkspaceInbox['digestPreview']>; coverage: Pick<WorkspaceInbox,
  'fileCount' | 'filesTruncated' | 'coverageTruncated'> & { files: Pick<WorkspaceInboxFile, 'id' | 'title' | 'coverage'>[] } };

function renderHome(loaderData: Awaited<ReturnType<typeof loader>>['data'], search: string) {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/workspaces/${workspaceId}${search}`] },
    createElement(WorkspaceHome, { loaderData })));
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('workspace digest home route with disposable Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let store: ReturnType<typeof createPolicyFileEventStore>;
  let headers: Headers;
  let userId: string;
  let clock = Date.parse('2026-12-16T12:00:00Z');

  const settings = {
    APP_ORIGIN: origin,
    APP_AUTH_SECRET: 'only-for-the-local-digest-fixture-test-012345',
    APP_GOOGLE_CLIENT_ID: 'digest-fixture.apps.googleusercontent.com',
    APP_GOOGLE_CLIENT_SECRET: 'local-digest-test-client-secret',
    APP_STAFF_DOMAIN: 'staff.example',
  };

  async function loadHome(search = '?digest=preview&lang=fr', target = workspaceId, session: Headers | null = headers, kill?: string) {
    const pattern = '/workspaces/:workspaceId';
    const url = new URL(`/workspaces/${target}${search}`, origin);
    const request = new Request(url, { headers: session ?? undefined });
    const context = new RouterContextProvider();
    const args = { request, url, context, params: { workspaceId: target }, pattern };
    context.set(appEnv, { ...settings, APP_AUTH_DB: database, WORKSPACE_GATE_KILL: kill });
    await workspaceAuthMiddleware(args);
    await workspaceScopeMiddleware(args);
    return loader(args);
  }

  async function commit(ids: string[], options: { match?: PolicyFileEventMatchOrigin; partial?: boolean } = {}) {
    const lane = { workspaceId, fileId, source: 'gazette', language: 'fr', partition: 'regular' } as const;
    const now = clock;
    clock += 60_000;
    const state = await store.readSourceLane(lane);
    const cursorStart = state?.cursor ?? null;
    const nextCursor = `page-${now}`;
    const lease = await store.reserveSourcePage({ ...lane, expectedCursor: cursorStart,
      expectedLaneVersion: state?.laneVersion ?? 0, ruleVersion: state?.ruleVersion ?? 1, now, leaseMilliseconds: 30_000 });
    if (!lease) throw new Error('Expected the fixture source-page lease');
    const events: PolicyFileEventInput[] = ids.map(nativeId => ({ source: lane.source, language: lane.language, nativeId,
      eventKind: 'added', revisionFingerprint: `revision-${nativeId}`, sourceUrl,
      firstObservedAt: new Date(now + 5).toISOString(), published: { value: '2026-12-15', precision: 'day', timezone: null },
      payload: { secret: eventPayload }, provenance: { fixture: 'home-digest' } }));
    return store.commitSourcePage({ lease, nextCursor, events, now: now + 10,
      matches: options.match ? events.map(event => ({ workspaceId, fileId, source: event.source, language: event.language,
        nativeId: event.nativeId, eventKind: event.eventKind, revisionFingerprint: event.revisionFingerprint,
        ruleRevisionId: revisionId, reasonCodes: ['watch-term-after'], origin: options.match })) : [],
      observation: { runId: nextCursor, pageId: nextCursor, cursorStart, cursorEnd: nextCursor,
        startedAt: new Date(now).toISOString(), endedAt: new Date(now + 10).toISOString(),
        outcome: options.partial ? 'partial' : 'success', coverageThrough: options.partial ? null : '2026-12-15',
        knownGaps: options.partial ? [{ kind: 'omitted-item', detail: 'Fixture coverage is partial.' }] : [],
        officialHeadEvidence: options.partial ? null : { fixture: true }, runComplete: !options.partial },
    });
  }

  beforeAll(async () => {
    const name = 'workspace-home-digest-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    store = createPolicyFileEventStore(database);
    const testAuth = auth({ baseURL: origin, secret: settings.APP_AUTH_SECRET,
      database: drizzleAdapter(drizzle(database, { schema: authSchema }), { provider: 'sqlite', schema: authSchema }),
      advanced: { cookiePrefix: 'civicsignal' }, plugins: [testUtils()] });
    const { test } = await testAuth.$context;
    const member = await test.saveUser(test.createUser({ email: 'member@staff.example', emailVerified: true }));
    const other = await test.saveUser(test.createUser({ email: 'other@staff.example', emailVerified: true }));
    userId = member.id;
    const otherUserId = other.id;
    ({ headers } = await test.login({ userId }));

    await database.batch([
      database.prepare("INSERT INTO workspace(id, name) VALUES (?, 'Digest fixture'), (?, 'Other tenant')")
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('digest-member', ?, ?, 'member'), ('other-member', ?, ?, 'owner')`).bind(workspaceId, userId, otherWorkspaceId, otherUserId),
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        (?, ?, 'Fiscal measures', ?), (?, ?, 'Bounded coverage', ?), (?, 'hidden', 'Other tenant policy file', ?)`)
        .bind(workspaceId, fileId, userId, workspaceId, unknownFileId, userId, otherWorkspaceId, otherUserId),
      database.prepare(`INSERT INTO policy_file_criteria_revision
        (workspace_id, file_id, revision_id, sequence, criteria_json, origin, actor_user_id, created_at, reason, operation_id)
        VALUES (?, ?, ?, 1, '{"termFr":"mesures"}', 'setup', ?, ?, 'Fixture seed', 'fiscal-criteria')`)
        .bind(workspaceId, fileId, revisionId, userId, clock),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id, file_id, current_revision_id, version)
        VALUES (?, ?, ?, 1)`).bind(workspaceId, fileId, revisionId),
    ]);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('requires a verified session and authorized workspace and keeps normal inbox data opt-in free', async () => {
    const signedOut = await loadHome(undefined, workspaceId, null).catch(error => error);
    expect(signedOut).toMatchObject({ status: 302 });
    const redirect = new URL(signedOut.headers.get('Location'), origin);
    expect(redirect.searchParams.get('continue')).toBe(`/workspaces/${workspaceId}?digest=preview&lang=fr`);
    await expect(loadHome(undefined, otherWorkspaceId)).rejects.toMatchObject({ status: 404 });

    const normal = await loadHome('?lang=fr');
    expect(normal.data).toHaveProperty('inbox');
    expect(normal.data).not.toHaveProperty('inbox.digestPreview');
    const normalHtml = renderHome(normal.data, '?lang=fr');
    expect(normalHtml).toContain('Changements non lus');
    expect(normalHtml).toContain(`href="/workspaces/${workspaceId}?digest=preview&amp;lang=fr"`);
    const empty = await loadHome();
    expect(new Headers(empty.init?.headers).get('Cache-Control')).toBe('private, no-store');
    expect(empty.data).toMatchObject({ digestPreview: { state: 'ready', groups: [] } });
    expect((empty.data as DigestData).coverage.files.every(file => file.coverage.lanes.length === 0)).toBe(true);
    const emptyHtml = renderHome(empty.data, '?digest=preview&lang=fr');
    expect(emptyHtml).toContain('Aperçu du récapitulatif');
    expect(emptyHtml).toContain('Aperçu seulement');
    expect(emptyHtml).not.toContain('Changements non lus');
  }, 45_000);

  it('keeps the original event reachable beyond the latest history page and excludes backfill', async () => {
    await commit(['live-notice'], { match: 'live' });
    await commit(['backfill-only'], { match: 'backfill' });
    await commit(Array.from({ length: 50 }, (_, index) => `unmatched-${index}`), { partial: true });
    await database.prepare(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n < 1001)
      INSERT INTO policy_file_event_lane (workspace_id, file_id, source, language, partition_key, lane_version, rule_version)
      SELECT ?, ?, 'gazette', 'en', 'fixture-' || n, 0, 1 FROM seq`).bind(workspaceId, unknownFileId).run();

    const result = await loadHome();
    expect(result.data).not.toHaveProperty('inbox');
    expect(result.data).not.toHaveProperty('recentChecks');
    const { digestPreview, coverage } = result.data as DigestData;
    expect(digestPreview).toMatchObject({ state: 'ready', truncated: false, coverageLimited: true, groups: [{ fileId, fileTitle: 'Fiscal measures' }] });
    expect(coverage.coverageTruncated).toBe(true);
    expect(coverage.files.find(file => file.id === fileId)?.coverage).toMatchObject({ state: 'gap', lanes: [{ state: 'partial' }] });
    expect(coverage.files.find(file => file.id === unknownFileId)?.coverage.state).toBe('unknown');
    const items = digestPreview.groups.flatMap(group => group.items);
    expect(items).toHaveLength(1);
    const [item] = items;
    if (!item) throw new Error('Expected one preview event');
    expect(item).toMatchObject({ nativeId: 'live-notice', sourceUrl, language: 'fr', revisionFingerprint: 'revision-live-notice', position: 1 });
    expect(JSON.stringify(result.data)).not.toContain(eventPayload);
    expect(JSON.stringify(result.data)).not.toContain('Other tenant policy file');

    const actor = { workspaceId, userId, fileId };
    const latest = await listPolicyFileHistoryPage(database, actor, new URLSearchParams());
    expect(latest.page?.events.some(event => event.eventId === item.eventId)).toBe(false);
    const html = renderHome(result.data, '?digest=preview&lang=fr');
    expect(html).toContain(`href="${sourceUrl.replace('&', '&amp;')}" hrefLang="fr"`);
    expect(html).toContain('Source: Gazette');
    expect(html).toContain('Révision de la source');
    expect(html).not.toContain('regular');
    const href = /href="([^"]*#policy-file-event-1)"/u.exec(html)?.[1]?.replaceAll('&amp;', '&');
    if (!href) throw new Error('Expected the route to link to the original event');
    const target = new URL(href, origin);
    expect(target.pathname).toBe(`/workspaces/${workspaceId}/files/${fileId}`);
    expect(target.searchParams.get('lang')).toBe('fr');
    const linked = await listPolicyFileHistoryPage(database, actor, target.searchParams);
    expect(linked).toMatchObject({ state: 'ready', page: { events: expect.arrayContaining([
      expect.objectContaining({ position: item.position, eventId: item.eventId, readAt: null }),
    ]) } });
    expect(await database.prepare('SELECT COUNT(*) AS count FROM policy_file_event_read_receipt').first('count')).toBe(0);

    await commit(Array.from({ length: digestPreview.limit + 1 }, (_, index) => `new-change-${index}`), { match: 'live' });
    const bounded = (await loadHome()).data as DigestData;
    expect(bounded.digestPreview.truncated).toBe(true);
    expect(bounded.digestPreview.groups.flatMap(group => group.items)).toHaveLength(digestPreview.limit);
  }, 45_000);

  it('does not disclose the projection when workspace core access is gated or membership is revoked', async () => {
    const gated = await loadHome(undefined, workspaceId, headers, 'workspace.core');
    expect(gated.data).not.toHaveProperty('digestPreview');
    expect(gated.data).not.toHaveProperty('inbox.digestPreview');
    await database.prepare("DELETE FROM workspace_member WHERE workspace_id = ? AND user_id = ?").bind(workspaceId, userId).run();
    await expect(loadHome()).rejects.toMatchObject({ status: 404 });
  }, 45_000);
});
