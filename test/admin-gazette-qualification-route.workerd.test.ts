import { auth } from '@chester-hill-solutions/auth-d1';
import { createHash } from 'node:crypto';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, RouterContextProvider, StaticRouterProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  gazetteQualificationEvidenceReader, type GazetteQualificationEvidenceReader,
} from '../services/home/app/admin-settings-controls.server';
import { appEnv, type AppEnv } from '../services/home/app/env.server';
// @ts-expect-error The tooling TypeScript config has no JSX; Vitest transforms the route, checked by typecheck:app.
import AdminSettings, { headers as routeHeaders, loader } from '../services/home/app/routes/admin-settings';
import { GAZETTE_QUALIFICATION_SCOPE } from '../src/admin/gazette-qualification-evidence';
import { qualificationExpectationKey } from '../src/admin/qualification';
import { canonicalJson } from '../src/web/policy-source-evidence';
import fixture from './fixtures/gazette/qualification-part-ii-en.json';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const origin = 'https://civic.example';
const path = '/admin/settings';
const domain = 'staff.example';

function qualificationUrl(source = 'gazette-part-ii', language = 'en', partition = 'regular', locale = 'en') {
  const params = new URLSearchParams({
    control: 'qualification', sourceId: source, jobId: 'gazette.refresh', partition, language, lang: locale,
  });
  return `${origin}${path}?${params}`;
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('Gazette qualification evidence on the authenticated settings route', () => {
  let worker: Miniflare;
  let database: D1Database;
  let env: AppEnv;
  let staff: Headers;
  let denied: [Headers, number][];

  function context(read?: GazetteQualificationEvidenceReader) {
    const context = new RouterContextProvider();
    context.set(appEnv, env);
    if (read) context.set(gazetteQualificationEvidenceReader, read);
    return context;
  }

  async function load(url = qualificationUrl(), headers = staff, reader?: GazetteQualificationEvidenceReader) {
    const response = await loader({ request: new Request(url, { headers }), context: context(reader), params: {} });
    expect(new Headers(response.init?.headers).get('Cache-Control')).toBe('private, no-store');
    const body = response.data;
    if (body.state !== 'ready' || body.control.state !== 'ready') throw new Error('Expected a ready settings control');
    return body.control;
  }

  async function render(url: string, reader?: GazetteQualificationEvidenceReader) {
    const handler = createStaticHandler([{ id: 'settings', path, loader, Component: AdminSettings }]);
    const result = await handler.query(new Request(url, { headers: staff }), { requestContext: context(reader) });
    if (result instanceof Response) throw new Error('Expected settings route context');
    expect(result.statusCode).toBe(200);
    expect(result.errors).toBeNull();
    const headers = routeHeaders({
      loaderHeaders: result.loaderHeaders.settings, actionHeaders: new Headers(), parentHeaders: new Headers(), errorHeaders: undefined,
    });
    expect(headers.get('Cache-Control')).toBe('private, no-store');
    return renderToStaticMarkup(createElement(StaticRouterProvider, {
      router: createStaticRouter(handler.dataRoutes, result), context: result, hydrate: false,
    }));
  }

  async function settingsSnapshot() {
    const [settings, audit] = await database.batch([
      database.prepare('SELECT * FROM runtime_setting ORDER BY key'),
      database.prepare('SELECT * FROM runtime_setting_audit ORDER BY id'),
    ]);
    return { settings: settings?.results, audit: audit?.results };
  }

  beforeAll(async () => {
    const name = 'admin-gazette-qualification-route-test';
    worker = new Miniflare({ telemetry: { enabled: false }, workers: [{ config: {
      name, compatibilityDate: '2026-10-22', env: { DB: { type: 'd1', id: name, dev: { remote: false } } },
      manifest: { mainModule: 'worker.js', modules: { 'worker.js': {
        type: 'esm', contents: 'export default { fetch() { return new Response(null); } };',
      } } },
    } }] });
    database = await worker.getD1Database('DB', name);
    await applyHomeAuthMigrations(database);
    env = {
      APP_AUTH_DB: database, APP_ORIGIN: origin, APP_STAFF_DOMAIN: domain,
      APP_AUTH_SECRET: 'Local-only-test-secret-for-gazette-qualification',
      APP_GOOGLE_CLIENT_ID: 'local-client', APP_GOOGLE_CLIENT_SECRET: 'local-secret',
    };
    const testAuth = auth({
      baseURL: origin, secret: env.APP_AUTH_SECRET,
      database: drizzleAdapter(drizzle(database, { schema: authSchema }), { provider: 'sqlite', schema: authSchema }),
      advanced: { cookiePrefix: 'civicsignal' }, plugins: [testUtils()],
    });
    const { test } = await testAuth.$context;
    async function signIn(email: string, emailVerified = true, google = true) {
      const user = await test.saveUser(test.createUser({ email, emailVerified }));
      if (google) {
        const now = Date.now();
        await database.prepare(`INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
          VALUES (?, ?, 'google', ?, ?, ?)`).bind(crypto.randomUUID(), email, user.id, now, now).run();
      }
      return test.login({ userId: user.id });
    }
    ({ headers: staff } = await signIn(`operator@${domain}`));
    const { headers: revoked, user } = await signIn(`revoked@${domain}`);
    await database.prepare('DELETE FROM session WHERE user_id = ?').bind(user.id).run();
    denied = [
      [new Headers(), 302],
      [revoked, 302],
      [(await signIn('outsider@elsewhere.example')).headers, 403],
      [(await signIn(`unverified@${domain}`, false)).headers, 403],
      [(await signIn(`password@${domain}`, true, false)).headers, 403],
    ];
  }, 30_000);

  afterAll(async () => { await worker?.dispose(); }, 30_000);

  it('shows explicitly unavailable evidence on the normal unwired exact-scope read', async () => {
    const before = await settingsSnapshot();
    const view = await load();
    expect(view.gazetteEvidence).toMatchObject({
      state: 'unavailable', basis: null, window: null, counts: null,
      reasonCodes: ['manifest-unavailable', 'observed-export-unavailable', 'receipt-unavailable'],
    });
    const html = await render(qualificationUrl());
    expect(html).toContain('role="status">Evidence unavailable');
    expect(html).toContain('English observed record ID export');
    expect(html).not.toContain('<time');
    expect(await settingsSnapshot()).toEqual(before);
  });

  it('does not read evidence for denied or revoked sessions', async () => {
    const reader = vi.fn(async () => null);
    const before = await settingsSnapshot();
    for (const [headers, status] of denied) {
      await expect(load(qualificationUrl(), headers, reader)).rejects.toMatchObject({ status });
    }
    expect(reader).not.toHaveBeenCalled();
    expect(await settingsSnapshot()).toEqual(before);
  });

  it('does not read or return English Part II regular evidence for neighbouring scopes', async () => {
    const reader = vi.fn(async () => fixture.input);
    const before = await settingsSnapshot();
    for (const url of [
      qualificationUrl('gazette-part-ii', 'fr', 'regular', 'fr'),
      qualificationUrl('gazette-part-i'),
      qualificationUrl('gazette-part-ii', 'en', ''),
      qualificationUrl('gazette-part-ii', 'en', 'extra'),
      qualificationUrl('gazette-part-ii', '', 'regular'),
      qualificationUrl().replace('gazette.refresh', 'different.job'),
    ]) {
      expect((await load(url, staff, reader)).gazetteEvidence).toBeUndefined();
    }
    expect(reader).not.toHaveBeenCalled();
    expect(await settingsSnapshot()).toEqual(before);
  });

  it('returns and renders a bounded local fixture result for the exact English scope in French chrome', async () => {
    const before = await settingsSnapshot();
    const reader = vi.fn(async () => fixture.input);
    const target = `${origin}${path}?${new URLSearchParams({
      control: 'qualification', scopeId: qualificationExpectationKey(GAZETTE_QUALIFICATION_SCOPE), lang: 'fr',
    })}`;
    const view = await load(target, staff, reader);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(reader).toHaveBeenCalledWith();
    expect(view.gazetteEvidence).toMatchObject({
      scope: GAZETTE_QUALIFICATION_SCOPE, state: 'complete-local-replay', basis: 'synthetic-fixture',
      window: fixture.input.manifest.window, counts: { official: 2, observed: 2, missing: 0, unexpected: 0 },
    });
    const html = await render(target, reader);
    expect(html).toContain('role="status">Comparaison locale complète');
    expect(html).toContain('Données d’essai synthétiques');
    expect(html).toContain('Source anglaise · numéros réguliers');
    expect(html).toContain('Reçus d’exécution planifiée en anglais pour cette portée exacte');
    expect(html).toContain(`<time dateTime="${fixture.input.manifest.window.issueDate}">`);
    expect(html).toMatch(/<dt\b[^>]*>Identifiants attendus \(manifeste fourni\)<\/dt><dd\b[^>]*>2<\/dd>/u);
    expect(html).toMatch(/<dt\b[^>]*>Identifiants manquants<\/dt><dd\b[^>]*>0<\/dd>/u);
    for (const secret of [
      fixture.input.manifest.artifactId, fixture.input.observedExport.artifactId, fixture.input.receipt.runId,
      fixture.input.receipt.manifestSha256, fixture.input.receipt.observedExportSha256, ...fixture.input.observedExport.recordIds,
    ]) {
      expect(JSON.stringify(view.gazetteEvidence)).not.toContain(secret);
      expect(html).not.toContain(secret);
    }
    expect(await settingsSnapshot()).toEqual(before);
  });

  it('renders missing record counts, mismatches and unavailable reads as distinct evidence states', async () => {
    const before = await settingsSnapshot();
    const missing = structuredClone(fixture.input);
    missing.observedExport.recordIds = missing.observedExport.recordIds.slice(0, 1);
    missing.receipt.observedExportSha256 = createHash('sha256').update(canonicalJson(missing.observedExport)).digest('hex');
    const mismatch = {
      ...fixture.input, receipt: { ...fixture.input.receipt, scope: { ...fixture.input.receipt.scope, language: 'fr' } },
    };
    const partial = { manifest: fixture.input.manifest, observedExport: fixture.input.observedExport };

    expect((await load(qualificationUrl(), staff, async () => missing)).gazetteEvidence).toMatchObject({
      state: 'missing-records', counts: { official: 2, observed: 1, missing: 1, unexpected: 0 },
    });
    const missingHtml = await render(qualificationUrl(), async () => missing);
    expect(missingHtml).toContain('role="status">Expected IDs from the supplied manifest are missing from the observed export');
    expect(missingHtml).toMatch(/<dt\b[^>]*>Expected IDs \(supplied manifest\)<\/dt><dd\b[^>]*>2<\/dd>/u);
    expect(missingHtml).toMatch(/<dt\b[^>]*>Missing IDs<\/dt><dd\b[^>]*>1<\/dd>/u);
    const frenchMissingHtml = await render(qualificationUrl('gazette-part-ii', 'en', 'regular', 'fr'), async () => missing);
    expect(frenchMissingHtml).toContain('role="status">Des identifiants attendus selon le manifeste fourni sont absents de l’export observé');
    expect((await load(qualificationUrl(), staff, async () => mismatch)).gazetteEvidence).toMatchObject({
      state: 'mismatched', window: null, counts: null, reasonCodes: ['receipt-scope-mismatch'],
    });
    const mismatchHtml = await render(qualificationUrl(), async () => mismatch);
    expect(mismatchHtml).toContain('role="status">Evidence mismatch');
    expect(mismatchHtml).not.toContain('<time');
    expect((await load(qualificationUrl(), staff, async () => partial)).gazetteEvidence).toMatchObject({
      state: 'unavailable', window: null, counts: null, reasonCodes: ['receipt-unavailable'],
    });
    const failure = 'private reader error';
    const unavailableHtml = await render(qualificationUrl(), async () => { throw new Error(failure); });
    expect(unavailableHtml).toContain('role="status">Evidence unavailable');
    expect(unavailableHtml).not.toContain(failure);
    expect(await settingsSnapshot()).toEqual(before);
  });
});
