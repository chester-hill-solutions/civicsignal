import { auth } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, RouterContextProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { readWorkspaceFeed } from '../src/web/workspace-feed.server';
import { readPolicyFileFeed } from '../src/web/policy-file-feed.server';
import { defaultFeedCoverage, feedCoverageCell, type FeedCoverage } from '../src/web/policy-file-feed';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
import { workspaceAuthMiddleware, workspaceScopeMiddleware } from '../services/home/app/middleware.server';
import type { WorkspaceFeedResult } from '../src/web/workspace-feed';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { loader } from '../services/home/app/routes/workspace-feed';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceFeedView } from '../services/home/app/workspace-feed-page';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const origin = 'https://civic.example';
const workspaceId = 'feed-workspace';
const otherWorkspaceId = 'feed-other-workspace';
const alphaFile = 'feed-alpha';
const betaFile = 'feed-beta';
const hiddenFile = 'feed-hidden';
const API_CREDENTIALS = JSON.stringify({ [workspaceId]: { id: workspaceId, key: 'local-server-key' } });

const criteria = (termEn: string, termFr: string) => JSON.stringify({
  question: 'What changed?', termEn, termFr, exclusionsEn: [], exclusionsFr: [],
});

function feedResponse(records: unknown[], coverage: Array<{ source: string; state: string; note?: string;
  languages?: Partial<Record<'en' | 'fr', { state: string; reason?: string }>> }>, checkedAt: string | null = '2026-12-16T12:00:00Z') {
  return Response.json({ records, coverage, hiddenExclusionCount: 0, checkedAt });
}

const alphaLive = {
  recordKey: 'gazette:alpha-notice', source: 'gazette', kind: 'notice', title: 'Clean electricity consultation',
  meta: { type: 'Notice', subtype: 'Consultation notice', date: '2026-12-15', deadline: '2026-12-20',
    deadlineState: 'stated', deadlineDateISO: '2026-12-20', language: 'fr', officialUrl: 'https://gazette.example/alpha' },
  matchReasons: ['term'], flags: [], saved: false, tracked: false,
  reader: { path: '', contentState: 'metadata-only' },
};
const betaLive = {
  recordKey: 'committee:beta-meeting', source: 'committee', kind: 'meeting', title: 'Housing committee meeting',
  meta: { type: 'Meeting', date: '2026-12-16', language: 'en', committee: 'Housing', officialUrl: 'https://committee.example/beta' },
  matchReasons: ['term'], flags: [], saved: false, tracked: false,
  reader: { path: '', contentState: 'metadata-only' },
};
const hiddenLive = {
  recordKey: 'gazette:hidden-secret', source: 'gazette', kind: 'notice', title: 'OTHER TENANT SECRET LIVE',
  meta: { type: 'Notice', date: '2026-12-17', language: 'fr', officialUrl: 'https://gazette.example/hidden' },
  matchReasons: ['term'], flags: [], saved: false, tracked: false,
  reader: { path: '', contentState: 'metadata-only' },
};

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('workspace feed route with disposable Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let headers: Headers;
  let ownerId: string;
  let memberId: string;
  let viewerId: string;
  let outsiderId: string;
  let outsiderHeaders: Headers;
  let memberHeaders: Headers;
  let viewerHeaders: Headers;

  const settings = {
    APP_ORIGIN: origin,
    APP_AUTH_SECRET: 'only-for-the-local-feed-fixture-test-012345',
    APP_GOOGLE_CLIENT_ID: 'feed-fixture.apps.googleusercontent.com',
    APP_GOOGLE_CLIENT_SECRET: 'local-feed-test-client-secret',
    APP_STAFF_DOMAIN: 'staff.example',
  };

  async function loadFeed(search = '', target = workspaceId, session: Headers | null = headers,
    env: Partial<AppEnv> = {}) {
    const url = new URL(`/workspaces/${target}/feed${search}`, origin);
    const request = new Request(url, { headers: session ?? undefined });
    const context = new RouterContextProvider();
    const args = { request, url, context, params: { workspaceId: target }, pattern: '/workspaces/:workspaceId/feed' };
    context.set(appEnv, { ...settings, APP_AUTH_DB: database, ...env });
    await workspaceAuthMiddleware(args);
    await workspaceScopeMiddleware(args);
    return loader(args);
  }

  async function count(table: string) {
    const row = await database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first<{ count: number }>();
    return Number(row?.count ?? 0);
  }

  function renderFeed(data: WorkspaceFeedResult, language: 'en' | 'fr') {
    return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [`/workspaces/${workspaceId}/feed${language === 'fr' ? '?lang=fr' : ''}`] },
      createElement(WorkspaceFeedView, { workspaceId, data, language })));
  }

  beforeAll(async () => {
    const name = 'workspace-feed-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    const testAuth = auth({ baseURL: origin, secret: settings.APP_AUTH_SECRET,
      database: drizzleAdapter(drizzle(database, { schema: authSchema }), { provider: 'sqlite', schema: authSchema }),
      advanced: { cookiePrefix: 'civicsignal' }, plugins: [testUtils()] });
    const { test } = await testAuth.$context;
    const owner = await test.saveUser(test.createUser({ email: 'owner@staff.example', emailVerified: true }));
    const member = await test.saveUser(test.createUser({ email: 'member@staff.example', emailVerified: true }));
    const viewer = await test.saveUser(test.createUser({ email: 'viewer@staff.example', emailVerified: true }));
    const outsider = await test.saveUser(test.createUser({ email: 'outsider@staff.example', emailVerified: true }));
    ownerId = owner.id;
    memberId = member.id;
    viewerId = viewer.id;
    outsiderId = outsider.id;
    ({ headers } = await test.login({ userId: ownerId }));
    ({ headers: memberHeaders } = await test.login({ userId: memberId }));
    ({ headers: viewerHeaders } = await test.login({ userId: viewerId }));
    ({ headers: outsiderHeaders } = await test.login({ userId: outsiderId }));

    const alphaNoteAt = Date.parse('2026-12-11T12:00:00Z');
    const betaNoteAt = Date.parse('2026-12-14T12:00:00Z');
    const hiddenNoteAt = Date.parse('2026-12-17T12:00:00Z');
    await database.batch([
      database.prepare("INSERT INTO workspace(id, name) VALUES (?1, 'Feed fixture'), (?2, 'Other tenant')")
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('feed-owner-member', ?1, ?2, 'owner'), ('feed-member-member', ?1, ?3, 'member'),
        ('feed-viewer-member', ?1, ?6, 'viewer'), ('feed-outsider-member', ?4, ?5, 'owner')`)
        .bind(workspaceId, ownerId, memberId, otherWorkspaceId, outsiderId, viewerId),
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        (?1, ?2, 'Clean electricity', ?5), (?1, ?3, 'Housing', ?5), (?4, ?6, 'Other tenant secret file', ?7)`)
        .bind(workspaceId, alphaFile, betaFile, otherWorkspaceId, ownerId, hiddenFile, outsiderId),
      database.prepare(`INSERT INTO policy_file_criteria_revision
        (workspace_id, file_id, revision_id, sequence, criteria_json, origin, actor_user_id, created_at, reason, operation_id)
        VALUES (?1, ?2, 'alpha-rev-1', 1, ?4, 'setup', ?5, 1, 'Fixture', 'alpha-op'),
          (?1, ?3, 'beta-rev-1', 1, ?6, 'setup', ?5, 1, 'Fixture', 'beta-op'),
          (?7, ?8, 'hidden-rev-1', 1, ?9, 'setup', ?10, 1, 'Fixture', 'hidden-op')`)
        .bind(workspaceId, alphaFile, betaFile, criteria('clean electricity', 'électricité propre'),
          ownerId, criteria('housing', 'logement'), otherWorkspaceId, hiddenFile, criteria('hidden secret', 'secret caché'), outsiderId),
      database.prepare(`INSERT INTO policy_file_criteria_head(workspace_id, file_id, current_revision_id, version) VALUES
        (?1, ?2, 'alpha-rev-1', 1), (?1, ?3, 'beta-rev-1', 1), (?4, ?5, 'hidden-rev-1', 1)`)
        .bind(workspaceId, alphaFile, betaFile, otherWorkspaceId, hiddenFile),
      database.prepare(`INSERT INTO policy_file_note(workspace_id, file_id, id, author_id, body, created_at) VALUES
        (?1, ?2, 'alpha-note', ?4, 'Alpha saved note', ?5),
        (?1, ?3, 'beta-note', ?4, 'Beta saved note', ?6),
        (?7, ?8, 'hidden-note', ?9, 'OTHER TENANT SECRET NOTE', ?10)`)
        .bind(workspaceId, alphaFile, betaFile, ownerId, alphaNoteAt, betaNoteAt, otherWorkspaceId, hiddenFile, outsiderId, hiddenNoteAt),
    ]);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('aggregates only the member workspace files and never mutates unread or reviewed state', async () => {
    const before = {
      events: await count('policy_file_event'),
      receipts: await count('policy_file_event_read_receipt'),
      reviews: await count('policy_file_review_state'),
      notes: await count('policy_file_note'),
    };
    const result = await readWorkspaceFeed(database, { workspaceId, userId: ownerId });
    expect(result.files.map(file => file.id).sort()).toEqual([alphaFile, betaFile].sort());
    expect(result.rows.map(row => row.title)).toEqual(['Beta saved note', 'Alpha saved note']);
    expect(result.rows.map(row => row.fileTitle)).toEqual(['Housing', 'Clean electricity']);
    expect(result.rows.every(row => row.fileId !== hiddenFile)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('OTHER TENANT SECRET');
    expect(result.files.every(file => file.state === 'available')).toBe(true);
    expect(result.files.find(file => file.id === alphaFile)?.coverage.find(item => item.source === 'gazette')?.state).toBe('partial');
    expect(result.filesTruncated).toBe(false);
    expect(result.rowsTruncated).toBe(false);

    const member = await readWorkspaceFeed(database, { workspaceId, userId: memberId });
    expect(member.files.map(file => file.id).sort()).toEqual([alphaFile, betaFile].sort());
    await expect(readWorkspaceFeed(database, { workspaceId, userId: outsiderId })).rejects.toMatchObject({ status: 404 });
    await expect(readWorkspaceFeed(database, { workspaceId: otherWorkspaceId, userId: ownerId })).rejects.toMatchObject({ status: 404 });

    expect(await count('policy_file_event')).toBe(before.events);
    expect(await count('policy_file_event_read_receipt')).toBe(before.receipts);
    expect(await count('policy_file_review_state')).toBe(before.reviews);
    expect(await count('policy_file_note')).toBe(before.notes);
  }, 30_000);

  it('returns route capability flags and keeps viewers read-only', async () => {
    const owner = await loadFeed('', workspaceId, headers);
    expect(owner.data).toMatchObject({
      flagsEnabled: true, readerEnabled: true, canWrite: true, canBrief: true,
    });
    const viewer = await loadFeed('', workspaceId, viewerHeaders);
    expect(viewer.data).toMatchObject({
      flagsEnabled: false, readerEnabled: true, canWrite: false, canBrief: false,
    });
    const gated = await loadFeed('', workspaceId, headers, { WORKSPACE_GATE_KILL: 'workspace.reader,workspace.brief' });
    expect(gated.data).toMatchObject({
      flagsEnabled: true, readerEnabled: false, canWrite: true, canBrief: false,
    });
  }, 30_000);

  it('excludes current-term dismissed rows, keeps unrelated-term dismissals, exposes flags and ignores URL filters in the bounded loader', async () => {
    const now = Date.now();
    await database.batch([
      database.prepare(`INSERT INTO policy_file_feed_dismissal(workspace_id,file_id,record_key,term,reason,created_by,created_at)
        VALUES (?1,?2,'note:alpha-note','clean electricity','off-topic',?3,?4)`).bind(workspaceId, alphaFile, ownerId, now),
      database.prepare(`INSERT INTO policy_file_feed_dismissal(workspace_id,file_id,record_key,term,reason,created_by,created_at)
        VALUES (?1,?2,'note:beta-note','other term','wrong-subject',?3,?4)`).bind(workspaceId, betaFile, ownerId, now),
      database.prepare(`INSERT INTO policy_file_feed_flag(workspace_id,file_id,record_key,flag,created_by,created_at)
        VALUES (?1,?2,'note:beta-note','priority',?3,?4)`).bind(workspaceId, betaFile, ownerId, now),
    ]);
    try {
      const before = {
        events: await count('policy_file_event'),
        receipts: await count('policy_file_event_read_receipt'),
        reviews: await count('policy_file_review_state'),
        notes: await count('policy_file_note'),
      };
      const loaded = await loadFeed(
        '?lang=fr&file=alpha&source=gazette&flag=priority&saved=saved&from=2026-12-01&to=2026-12-31', workspaceId, headers);
      expect(loaded.data).toMatchObject({ denied: null, workspaceId, language: 'fr' });
      const payload = loaded.data as unknown as WorkspaceFeedResult;
      expect(payload.rows.map(row => row.recordKey)).toEqual(['note:beta-note']);
      const beta = payload.rows.find(row => row.recordKey === 'note:beta-note');
      expect(beta).toMatchObject({ flags: ['priority'], dismissed: false });
      expect(payload.files.find(file => file.id === alphaFile)).toMatchObject({
        dismissedCount: 1, hiddenExclusionCount: 0, rowCount: 0, truncated: false,
      });
      expect(payload.files.find(file => file.id === betaFile)).toMatchObject({
        dismissedCount: 0, hiddenExclusionCount: 0, rowCount: 1, truncated: false,
      });
      expect(JSON.stringify(payload)).not.toContain('Alpha saved note');
      expect(JSON.stringify(payload)).not.toContain('OTHER TENANT SECRET');
      expect(await count('policy_file_event')).toBe(before.events);
      expect(await count('policy_file_event_read_receipt')).toBe(before.receipts);
      expect(await count('policy_file_review_state')).toBe(before.reviews);
      expect(await count('policy_file_note')).toBe(before.notes);
    } finally {
      await database.batch([
        database.prepare('DELETE FROM policy_file_feed_dismissal WHERE workspace_id = ?1').bind(workspaceId),
        database.prepare('DELETE FROM policy_file_feed_flag WHERE workspace_id = ?1').bind(workspaceId),
      ]);
    }
  }, 30_000);

  it('enforces verified session, workspace membership and feature gates without reading data', async () => {
    const signedOut = await loadFeed('?lang=fr', workspaceId, null).catch(error => error);
    expect(signedOut).toMatchObject({ status: 302 });
    const redirect = new URL(signedOut.headers.get('Location'), origin);
    expect(redirect.searchParams.get('continue')).toBe(`/workspaces/${workspaceId}/feed?lang=fr`);

    await expect(loadFeed('', workspaceId, outsiderHeaders)).rejects.toMatchObject({ status: 404 });
    await expect(loadFeed('', otherWorkspaceId, outsiderHeaders).then(value => value.data))
      .resolves.toMatchObject({ workspaceId: otherWorkspaceId });

    const disabled = await loadFeed('', workspaceId, headers, { WORKSPACE_GATE_KILL: 'workspace.file_feed' });
    expect(disabled.data).toMatchObject({ workspaceId, denied: { allowed: false, denial: 'feature_unavailable' } });
    expect(disabled.data).not.toHaveProperty('rows');

    const coreDisabled = await loadFeed('', workspaceId, headers, { WORKSPACE_GATE_KILL: 'workspace.core' });
    expect(coreDisabled.data).toMatchObject({ denied: { allowed: false, denial: 'feature_unavailable' } });
    expect(coreDisabled.data).not.toHaveProperty('rows');
  }, 30_000);

  it('loads live records once from the workspace API across authorized files and keeps French UI and tenant isolation', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      expect(url.pathname).toBe('/api/workspace/feed');
      expect(request.headers.get('X-CivicSignal-Workspace')).toBe(workspaceId);
      expect(request.headers.get('Authorization')).toBe('Bearer local-server-key');
      const term = url.searchParams.get('termEn') ?? url.searchParams.get('termFr') ?? '';
      if (term.includes('clean')) {
        return feedResponse([alphaLive], [{ source: 'gazette', state: 'partial', note: 'Fixture partial Gazette.' }]);
      }
      if (term.includes('housing')) {
        return feedResponse([betaLive], [{ source: 'committee', state: 'covered',
          languages: {
            en: { state: 'checked', reason: 'configured-checked' },
            fr: { state: 'checked', reason: 'configured-checked' },
          } }]);
      }
      if (term.includes('hidden')) return feedResponse([hiddenLive], [{ source: 'gazette', state: 'covered' }]);
      return feedResponse([], []);
    });

    const before = {
      events: await count('policy_file_event'),
      receipts: await count('policy_file_event_read_receipt'),
      reviews: await count('policy_file_review_state'),
    };
    const loaded = await loadFeed('?lang=fr', workspaceId, headers, {
      CIVICSIGNAL_API: { fetch: fetchMock } as unknown as AppEnv['CIVICSIGNAL_API'],
      WORKSPACE_API_CREDENTIALS: API_CREDENTIALS,
    });
    expect(loaded.data).toMatchObject({ denied: null, workspaceId, language: 'fr' });
    const payload = loaded.data as unknown as WorkspaceFeedResult;
    expect(payload.rows.map(row => row.title)).toEqual([
      'Housing committee meeting', 'Clean electricity consultation', 'Beta saved note', 'Alpha saved note',
    ]);
    expect(payload.rows.map(row => row.source)).toEqual(['committee', 'gazette', 'note', 'note']);
    expect(payload.rows.find(row => row.title === 'Clean electricity consultation')).toMatchObject({
      fileId: alphaFile, fileTitle: 'Clean electricity', source: 'gazette',
      meta: { language: 'fr', dateISO: '2026-12-15', deadlineState: 'stated', deadlineDateISO: '2026-12-20' },
      officialUrl: 'https://gazette.example/alpha',
    });
    expect(payload.files.find(file => file.id === alphaFile)?.coverage.find(item => item.source === 'gazette'))
      .toMatchObject({ state: 'partial' });
    expect(payload.files.find(file => file.id === betaFile)?.observation?.outcome).toBe('success');
    expect(JSON.stringify(payload)).not.toContain('OTHER TENANT SECRET');
    expect(JSON.stringify(payload)).not.toContain(hiddenFile);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const requestedTerms = fetchMock.mock.calls.map(call => {
      const request = call[0] instanceof Request ? call[0] : new Request(call[0] as URL);
      return new URL(request.url).searchParams.get('termEn') ?? new URL(request.url).searchParams.get('termFr') ?? '';
    });
    expect(requestedTerms.some(term => term.includes('hidden'))).toBe(false);
    expect(requestedTerms.some(term => term.includes('clean'))).toBe(true);
    expect(requestedTerms.some(term => term.includes('housing'))).toBe(true);

    const html = renderFeed(payload, 'fr');
    expect(html).toContain('Fil');
    expect(html).toContain('Clean electricity consultation');
    expect(html).toContain('Housing committee meeting');
    expect(html).toContain('Clean electricity');
    expect(html).toContain('Source officielle');
    expect(html).toContain('https://gazette.example/alpha');
    expect(html).not.toContain('OTHER TENANT SECRET');
    expect(html).not.toContain(hiddenFile);

    expect(await count('policy_file_event')).toBe(before.events);
    expect(await count('policy_file_event_read_receipt')).toBe(before.receipts);
    expect(await count('policy_file_review_state')).toBe(before.reviews);
  }, 30_000);

  it('renders honest partial coverage when the API is not connected and the English page for the owner', async () => {
    const loaded = await loadFeed('', workspaceId, headers);
    const payload = loaded.data as unknown as WorkspaceFeedResult;
    const html = renderFeed(payload, 'en');
    expect(html).toContain('Feed');
    expect(html).toContain('Beta saved note');
    expect(html).toContain('Alpha saved note');
    expect(html).toContain('Coverage and availability');
    expect(html).toContain('this is not an all-clear');
    expect(html).toContain('Not covered');
    expect(html).not.toContain('OTHER TENANT SECRET');
  }, 30_000);

  it('propagates funding and consultation attribution without excerpts, proofs or state mutation', async () => {
    const fundingBody = 'Source: Natural Sciences and Engineering Research Council of Canada (NSERC). Metadata only; not the official version. Non-commercial use only under the Canada.ca Terms and conditions (https://www.canada.ca/en/transparency/terms.html); commercial reproduction is not approved.';
    const consultationBody = 'Contains information licensed under the Open Government Licence – Canada. Source: Government of Canada Open Dialogue – Consultations catalogue. Licence: https://open.canada.ca/en/open-government-licence-canada; dataset: https://open.canada.ca/data/en/dataset/example.';
    const consultationLive = {
      recordKey: 'consultation:alpha:en', source: 'consultation', kind: 'consultation', title: 'Live consultation fixture',
      meta: { type: 'Consultation', subtype: 'ESDC · Open', language: 'en', body: consultationBody, officialUrl: 'https://example.test/consultation' },
      excerpt: 'SECRET_CONSULTATION_EXCERPT', matchReasons: ['term'], flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' },
    };
    const fundingLive = {
      recordKey: 'funding:alpha:en', source: 'funding', kind: 'funding', title: 'Live funding fixture',
      meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en', body: fundingBody, officialUrl: 'https://example.test/funding' },
      excerpt: 'SECRET_FUNDING_EXCERPT', matchReasons: ['term'], flags: [], saved: false, tracked: false,
      reader: { path: '', contentState: 'metadata-only' },
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const request = input instanceof Request ? input : new Request(input);
      const url = new URL(request.url);
      if (url.pathname !== '/api/workspace/feed') return feedResponse([], []);
      const term = url.searchParams.get('termEn') ?? url.searchParams.get('termFr') ?? '';
      if (term.includes('clean')) {
        return feedResponse([consultationLive, fundingLive], [
          { source: 'consultation', state: 'partial', note: 'Fixture consultation.' },
          { source: 'funding', state: 'partial', note: 'Fixture funding.' },
        ]);
      }
      return feedResponse([], [{ source: 'committee', state: 'covered' }]);
    });
    const before = {
      events: await count('policy_file_event'),
      receipts: await count('policy_file_event_read_receipt'),
      reviews: await count('policy_file_review_state'),
    };
    const loaded = await loadFeed('', workspaceId, headers, {
      CIVICSIGNAL_API: { fetch: fetchMock } as unknown as AppEnv['CIVICSIGNAL_API'],
      WORKSPACE_API_CREDENTIALS: API_CREDENTIALS,
    });
    const payload = loaded.data as unknown as WorkspaceFeedResult;
    const consultation = payload.rows.find(row => row.recordKey === 'consultation:alpha:en');
    const funding = payload.rows.find(row => row.recordKey === 'funding:alpha:en');
    expect(consultation?.meta.attribution).toBe(consultationBody);
    expect(funding?.meta.attribution).toBe(fundingBody);
    for (const row of payload.rows) {
      expect(row).not.toHaveProperty('excerpt');
      expect(row).not.toHaveProperty('evidenceProof');
      expect(row).not.toHaveProperty('sourceKey');
      expect(row.meta).not.toHaveProperty('body');
      if (row.source === 'note') {
        expect(row).toMatchObject({ readerContentState: 'full', readerExcerpt: row.title });
      } else {
        expect(row).not.toHaveProperty('readerExcerpt');
        expect(row.readerContentState).toBe('metadata-only');
      }
    }
    const json = JSON.stringify(payload);
    expect(json).not.toContain('SECRET_CONSULTATION_EXCERPT');
    expect(json).not.toContain('SECRET_FUNDING_EXCERPT');
    expect(json).not.toContain('OTHER TENANT SECRET');

    const enHtml = renderFeed(payload, 'en');
    expect(enHtml).toContain('Rights notice');
    expect(enHtml).toContain('Non-commercial use only');
    expect(enHtml).toContain('Open Government Licence – Canada');
    expect(enHtml).toContain('href="https://www.canada.ca/en/transparency/terms.html"');
    expect(enHtml).toContain('href="https://open.canada.ca/en/open-government-licence-canada"');
    expect(enHtml).not.toContain('SECRET_');
    const frHtml = renderFeed(payload, 'fr');
    expect(frHtml).toContain('Avis sur les droits');
    expect(frHtml).toContain('Non-commercial use only');
    expect(frHtml).not.toContain('SECRET_');

    expect(await count('policy_file_event')).toBe(before.events);
    expect(await count('policy_file_event_read_receipt')).toBe(before.receipts);
    expect(await count('policy_file_review_state')).toBe(before.reviews);
  }, 30_000);

  it('preserves per-language cells and requires an explicit all-checked matrix for observation success', async () => {
    const actor = { workspaceId, userId: ownerId, fileId: alphaFile };
    const criteria = (termEn: string) => ({
      question: 'Coverage matrix scope', termEn, termFr: '', exclusionsEn: [], exclusionsFr: [],
    });
    const call = (termEn: string, request: (path: string, query: Record<string, string | number>) => Promise<Response>) =>
      readPolicyFileFeed(database, actor, { language: 'en', criteria: criteria(termEn), committeeRequest: request });

    const checked: FeedCoverage[] = [{ source: 'bill', state: 'covered', note: 'Explicit checked report.',
      languages: {
        en: { state: 'checked', reason: 'configured-checked', runComplete: true },
        fr: { state: 'checked', reason: 'configured-checked', runComplete: true },
      } }];
    const success = await call('matrix success', async () => Response.json({ records: [], coverage: checked,
      hiddenExclusionCount: 0, checkedAt: null }));
    expect(success.observation.outcome).toBe('success');
    expect(success.observation.lastSuccessAt).toEqual(expect.any(String));
    expect(success.coverage).toEqual(checked);
    expect(success.coverage[0]?.languages).toEqual(checked[0]?.languages);

    const legacyCoverage: FeedCoverage[] = [{ source: 'bill', state: 'covered' }];
    const legacy = await call('matrix legacy', async () => Response.json({ records: [], coverage: legacyCoverage,
      hiddenExclusionCount: 0, checkedAt: null }));
    expect(legacy.observation.outcome).toBe('partial');
    expect(legacy.coverage[0]?.languages).toBeUndefined();
    expect(feedCoverageCell(legacy.coverage[0], 'en'))
      .toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });

    const mixedCoverage: FeedCoverage[] = [{ source: 'bill', state: 'covered',
      languages: {
        en: { state: 'checked', reason: 'configured-checked' },
        fr: { state: 'partial', reason: 'partial-source-window' },
      } }];
    const mixed = await call('matrix mixed', async () => Response.json({ records: [], coverage: mixedCoverage,
      hiddenExclusionCount: 0, checkedAt: null }));
    expect(mixed.observation.outcome).toBe('partial');
    expect(mixed.coverage).toEqual(mixedCoverage);

    const failed = await call('matrix failed', async () => new Response('unavailable', { status: 503 }));
    expect(failed.observation).toMatchObject({ outcome: 'unknown', lastSuccessAt: null, previewUnavailable: true });
    expect(failed.coverage).toEqual(defaultFeedCoverage());
    expect(failed.coverage.every(item => item.languages === undefined)).toBe(true);
    expect(feedCoverageCell(failed.coverage[0], 'fr'))
      .toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });

    const invalidCell = await call('matrix invalid', async () => Response.json({ records: [],
      coverage: [{ source: 'bill', state: 'covered', languages: { en: { state: 'definitely-covered' } } }],
      hiddenExclusionCount: 0, checkedAt: null }));
    expect(invalidCell.observation).toMatchObject({ outcome: 'unknown', lastSuccessAt: null, previewUnavailable: true });
    expect(invalidCell.coverage).toEqual(defaultFeedCoverage());
    expect(invalidCell.coverage.every(item => item.languages === undefined)).toBe(true);

    const explicitFailed = await call('matrix explicit failed', async () => Response.json({ records: [],
      coverage: [{ source: 'bill', state: 'unavailable', languages: {
        en: { state: 'failed', reason: 'failed-attempt' },
        fr: { state: 'failed', reason: 'failed-attempt' },
      } }], hiddenExclusionCount: 0, checkedAt: null }));
    expect(explicitFailed.observation).toMatchObject({ outcome: 'failed', lastSuccessAt: null });
    expect(explicitFailed.observation.previewUnavailable).toBeUndefined();
  }, 30_000);
});

