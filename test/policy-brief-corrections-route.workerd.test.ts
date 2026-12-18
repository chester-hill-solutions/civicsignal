import { auth } from '@chester-hill-solutions/auth-d1';
import { drizzleAdapter } from '@chester-hill-solutions/auth-d1/drizzle-adapter';
import { authSchema } from '@chester-hill-solutions/auth-d1/schema';
import { testUtils } from 'better-auth/plugins';
import { drizzle } from 'drizzle-orm/d1';
import { Miniflare } from 'miniflare';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, RouterContextProvider, StaticRouterProvider } from 'react-router';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { gazetteRecordId } from '../src/corpora/gazette';
import { assemblePolicyBrief, policyBriefFingerprint, policyBriefSourceKey } from '../src/web/policy-brief';
import { appEnv } from '../services/home/app/env.server';
import { workspaceAuthMiddleware, workspaceScopeMiddleware } from '../services/home/app/middleware.server';
import { listPolicyFileHistoryPage } from '../services/home/app/policy-file-history.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import SavedBrief, { action, loader } from '../services/home/app/routes/policy-saved-brief';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { action as composerAction, loader as composerLoader } from '../services/home/app/routes/policy-brief';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { loader as recipientLoader } from '../services/home/app/routes/policy-brief-share';
import { applyHomeAuthMigrations } from './helpers/home-migrations';

const origin = 'https://civic.example';
const workspaceId = 'correction-review';
const otherWorkspaceId = 'other-review-tenant';
const fileId = 'gazette-notices';
const otherFileId = 'other-file';
const briefId = '11111111-1111-4111-8111-111111111111';
const legacyBriefId = '22222222-2222-4222-8222-222222222222';
const eventDate = '2026-12-02';
const observedAt = `${eventDate}T12:00:00.000Z`;
const proofUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-12-09/html/erratum-fra.html';
const reason = 'The official erratum explicitly identifies the notice and corrects paragraph 3.';
const privatePayload = 'raw-ingest-payload-do-not-disclose';
const issue = { part: 'II', language: 'fr', issueDate: eventDate, volume: 160, issueNumber: 38 } as const;
const originalEvent = { position: 1, nativeId: gazetteRecordId(issue, 'notice-38'), metadataFingerprint: 'b'.repeat(64), eventKind: 'added' } as const;
const correctionEvent = { ...originalEvent, position: 61, metadataFingerprint: 'd'.repeat(64), eventKind: 'corrected' } as const;
const sourceUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-12-02/html/notice-fra.html';
const correctionUrl = 'https://gazette.gc.ca/rp-pr/p2/2026/2026-12-02/html/corrected-notice-fra.html';
const source = {
  source: 'gazette', sourceId: originalEvent.nativeId, revisionId: originalEvent.metadataFingerprint,
  revisionBasis: 'source-feed-metadata-fingerprint-v1', language: 'fr', sourceEvent: originalEvent,
  citation: 'Avis initial', sourceUrl, officialUrl: sourceUrl,
} as const;
const snapshot = { snapshotVersion: 2, references: [{ number: 1, source }], notes: [], provisionChecks: [], skeleton: { sections: [] } };
const attestation = { intent: 'attest-correction', oldPosition: '1', correctionPosition: '61', proofUrl, reason };
const saveCorrection = { intent: 'save-correction', oldPosition: '1', correctionPosition: '61' };
const replacementReason = 'I reviewed the replacement brief against the original share.';
const publishFields = { intent: 'publish', audience: 'external', lifetimeDays: '7' };
const pattern = '/workspaces/:workspaceId/files/:fileId/briefs/:briefId';

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1').sequential('saved brief correction route with verified sessions and Workerd D1', () => {
  let worker: Miniflare;
  let database: D1Database;
  let editor: Headers;
  let observer: Headers;
  let editorId: string;
  let observerId: string;

  const settings = {
    APP_ORIGIN: origin,
    APP_AUTH_SECRET: 'disposable-local-correction-fixture-only-012345',
    APP_GOOGLE_CLIENT_ID: 'fixture-correction.apps.googleusercontent.com',
    APP_GOOGLE_CLIENT_SECRET: 'dummy-local-client-secret',
    APP_STAFF_DOMAIN: 'staff.example',
  };

  async function invoke(options: {
    fields?: URLSearchParams; method?: string; sameOrigin?: boolean; session?: Headers | null;
    workspace?: string; file?: string; brief?: string; kill?: string; afterGate?: () => Promise<unknown>;
  } = {}) {
    const params = { workspaceId: options.workspace ?? workspaceId, fileId: options.file ?? fileId, briefId: options.brief ?? briefId };
    const url = new URL(`/workspaces/${params.workspaceId}/files/${params.fileId}/briefs/${params.briefId}?lang=fr`, origin);
    const headers = new Headers(options.session === undefined ? editor : options.session ?? undefined);
    const method = options.method ?? (options.fields ? 'POST' : 'GET');
    if (!['GET', 'HEAD'].includes(method)) headers.set('Origin', options.sameOrigin === false ? 'https://other.example' : origin);
    const request = new Request(url, { method, body: options.fields, headers });
    const context = new RouterContextProvider();
    context.set(appEnv, { ...settings, APP_AUTH_DB: database, WORKSPACE_GATE_KILL: options.kill });
    const args = { request, url, params, context, pattern };
    await workspaceAuthMiddleware(args);
    await workspaceScopeMiddleware(args);
    await options.afterGate?.();
    return method === 'GET' ? loader(args) : action(args);
  }

  async function composer(fields?: URLSearchParams) {
    const params = { workspaceId, fileId };
    const pattern = '/workspaces/:workspaceId/files/:fileId/brief';
    const url = new URL(`/workspaces/${workspaceId}/files/${fileId}/brief?revision=${briefId}&lang=fr`, origin);
    const headers = new Headers(editor);
    if (fields) headers.set('Origin', origin);
    const request = new Request(url, { method: fields ? 'POST' : 'GET', body: fields, headers });
    const context = new RouterContextProvider();
    context.set(appEnv, { ...settings, APP_AUTH_DB: database });
    const args = { request, url, params, context, pattern };
    await workspaceAuthMiddleware(args);
    await workspaceScopeMiddleware(args);
    return fields ? composerAction(args) : composerLoader(args);
  }

  async function recipient(token: string) {
    const url = new URL(`/brief-share/${token}?lang=fr`, origin);
    const request = new Request(url);
    const context = new RouterContextProvider();
    context.set(appEnv, { ...settings, APP_AUTH_DB: database });
    return recipientLoader({ request, url, params: { token }, context, pattern: '/brief-share/:token' });
  }

  async function render(
    routeData: Awaited<ReturnType<typeof loader>>['data'],
    language: 'en' | 'fr',
    actionData?: Awaited<ReturnType<typeof action>>['data'],
    target = briefId,
  ) {
    const path = `/workspaces/${workspaceId}/files/${fileId}/briefs/${target}`;
    const handler = createStaticHandler([{ path, element: createElement(SavedBrief, { loaderData: routeData, actionData }) }]);
    const context = await handler.query(new Request(`${origin}${path}?lang=${language}`));
    if (context instanceof Response) throw context;
    return renderToStaticMarkup(createElement(StaticRouterProvider, {
      router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
    }));
  }

  async function audit() {
    return (await database.prepare(`SELECT old_position AS oldPosition, correction_position AS correctionPosition,
      actor_user_id AS actor FROM policy_file_gazette_supersession`).all()).results;
  }

  beforeAll(async () => {
    const name = 'saved-brief-correction-route-test';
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
    const createUser = (email: string) => test.saveUser(test.createUser({ email, emailVerified: true }));
    editorId = (await createUser('editor@staff.example')).id;
    observerId = (await createUser('observer@staff.example')).id;
    ({ headers: editor } = await test.login({ userId: editorId }));
    ({ headers: observer } = await test.login({ userId: observerId }));

    const events = [originalEvent, correctionEvent].flatMap(event => {
      const label = event.position === 1 ? source.citation : 'Erratum attesté';
      const eventUrl = event.position === 1 ? sourceUrl : correctionUrl;
      const payload = { label, part: 'II', editionId: 'gazette-fixture-edition', publicationDate: eventDate,
        citationUrl: eventUrl, internal: privatePayload };
      const provenance = { adapter: 'source-feed-fingerprint-v1', redistribution: 'metadata-only', sourceObservations: [
        { feedSequenceId: event.position, rawSourceKind: event.eventKind, sourceObservedAt: observedAt },
      ] };
      const observationId = `fixture-observation-${event.position}`;
      return [
        database.prepare(`INSERT INTO policy_file_event(event_id, workspace_id, file_id, position, source, native_id,
            language, revision_fingerprint, event_kind, source_url, published_at, published_precision, event_at, event_precision,
            first_observed_at, payload_json, provenance_json)
          VALUES (?, ?, ?, ?, 'gazette', ?, 'fr', ?, ?, ?, ?, 'day', ?, 'instant', ?, ?, ?)`)
          .bind(`event-${event.position}`, workspaceId, fileId, event.position, event.nativeId, event.metadataFingerprint,
            event.eventKind, eventUrl, eventDate, observedAt, observedAt, JSON.stringify(payload), JSON.stringify(provenance)),
        database.prepare(`INSERT INTO policy_file_event_source_observation(observation_id, workspace_id, file_id,
            source, language, partition_key, run_id, page_id, page_fingerprint, started_at, ended_at, outcome, known_gaps_json)
          VALUES (?, ?, ?, 'gazette', 'fr', 'fixture', ?, '1', ?, ?, ?, 'partial', '[]')`)
          .bind(observationId, workspaceId, fileId, observationId, event.metadataFingerprint, observedAt, observedAt),
        database.prepare(`INSERT INTO policy_file_event_match(workspace_id, file_id, event_position, observation_id,
            rule_revision_id, reason_codes_json, origin)
          VALUES (?, ?, ?, ?, 'fixture-rule', '["watch-term-before"]', 'live')`)
          .bind(workspaceId, fileId, event.position, observationId),
      ];
    });
    const legacySource = { ...source, sourceEvent: undefined };
    const eventKey = 'a'.repeat(64);
    await database.batch([
      database.prepare("INSERT INTO workspace(id, name) VALUES (?, 'Gazette review'), (?, 'Other tenant')")
        .bind(workspaceId, otherWorkspaceId),
      database.prepare(`INSERT INTO workspace_member(id, workspace_id, user_id, role_id) VALUES
        ('review-editor', ?, ?, 'owner'), ('review-observer', ?, ?, 'viewer'), ('other-owner', ?, ?, 'owner')`)
        .bind(workspaceId, editorId, workspaceId, observerId, otherWorkspaceId, observerId),
      database.prepare(`INSERT INTO policy_file(workspace_id, id, title, created_by) VALUES
        (?, ?, 'Gazette file', ?), (?, ?, 'Other file', ?), (?, ?, 'Other tenant file', ?)`)
        .bind(workspaceId, fileId, editorId, workspaceId, otherFileId, editorId, otherWorkspaceId, fileId, observerId),
      ...[snapshot, { ...snapshot, references: [{ number: 1, source: legacySource }] }].map((stored, index) =>
        database.prepare(`INSERT INTO policy_file_saved_brief(workspace_id, file_id, id, title, language,
          author_id, author_name, saved_at, request_fingerprint, copy_text, snapshot_json)
          VALUES (?, ?, ?, 'Gazette saved brief', 'fr', ?, 'Fixture editor', ?, ?, 'Fixed copy', ?)`)
          .bind(workspaceId, fileId, index === 0 ? briefId : legacyBriefId, editorId, Date.parse(observedAt), 'c'.repeat(64), JSON.stringify(stored))),
      ...events,
      database.prepare(`WITH RECURSIVE seq(n) AS (SELECT 2 UNION ALL SELECT n + 1 FROM seq WHERE n < 60)
        INSERT INTO policy_file_event(event_id, workspace_id, file_id, position, source, native_id,
          language, revision_fingerprint, event_kind, first_observed_at, payload_json, provenance_json)
        SELECT 'fixture-fill-' || n, ?, ?, n, 'gazette', 'fixture-fill-' || n, 'fr',
          'filler-' || n, 'added', ?, '{}', '{}' FROM seq`).bind(workspaceId, fileId, observedAt),
      database.prepare(`INSERT INTO policy_file_gazette_reference(workspace_id, file_id, event_key, language,
          label, source_url, part, kind, publication_date, observed_at)
        VALUES (?, ?, ?, 'fr', ?, ?, 'II', 'added', ?, ?)`)
        .bind(workspaceId, fileId, eventKey, source.citation, sourceUrl, eventDate, observedAt),
      database.prepare(`INSERT INTO policy_file_gazette_reference_event_link(workspace_id, file_id, event_key, position)
        VALUES (?, ?, ?, 1)`).bind(workspaceId, fileId, eventKey),
    ]);
  }, 120_000);

  afterAll(async () => { await worker?.dispose(); });

  it('requires current verified session, feature, role, method and origin for writes', async () => {
    await expect(invoke({ session: null })).rejects.toMatchObject({ status: 302 });
    await expect(invoke({ session: null, fields: new URLSearchParams(attestation) })).rejects.toMatchObject({ status: 302 });
    const role = await invoke({ session: observer });
    expect(role.data).toMatchObject({ denied: expect.any(Object) });
    expect(role.data).not.toHaveProperty('review');
    await expect(invoke({ session: observer, fields: new URLSearchParams(attestation) })).rejects.toMatchObject({ status: 403 });
    const gated = await invoke({ kill: 'workspace.brief' });
    expect(gated.data).not.toHaveProperty('review');
    await expect(invoke({ kill: 'workspace.brief', fields: new URLSearchParams(attestation) })).rejects.toMatchObject({ status: 403 });
    await expect(invoke({ method: 'PATCH', fields: new URLSearchParams(attestation) })).rejects.toMatchObject({ status: 405 });
    await expect(invoke({ sameOrigin: false, fields: new URLSearchParams(attestation) })).rejects.toMatchObject({ status: 403 });
    const roleChange = (roleId: string) => database.prepare("UPDATE workspace_member SET role_id = ? WHERE id = 'review-editor'").bind(roleId).run();
    try {
      const revoked = await invoke({ fields: new URLSearchParams(attestation), afterGate: () => roleChange('viewer') });
      expect(revoked.init?.status).toBe(403);
      expect(revoked.data).toMatchObject({ state: 'forbidden' });
    } finally {
      await roleChange('owner');
    }
    expect(await audit()).toEqual([]);
  }, 60_000);

  it('rejects mismatched scopes, legacy references, missing or untrusted proof, and the old copy-only action', async () => {
    for (const scope of [{ workspace: otherWorkspaceId }, { file: otherFileId }, { brief: crypto.randomUUID() }]) {
      await expect(invoke(scope)).rejects.toMatchObject({ status: 404 });
      await expect(invoke({ ...scope, fields: new URLSearchParams(attestation) })).rejects.toMatchObject({ status: 404 });
    }
    expect((await invoke({ brief: legacyBriefId })).data).toMatchObject({
      review: { needsCorrection: false, citedEvents: [] }, candidates: [],
    });
    const legacy = await invoke({ brief: legacyBriefId, fields: new URLSearchParams(attestation) });
    expect(legacy.init?.status).toBe(400);
    for (const overrides of [{ proofUrl: '' }, { proofUrl: sourceUrl.replace('gazette.gc.ca', 'other.example') },
      { reason: '   ' }, { oldPosition: '2' }, { correctionPosition: '62' }, { intent: 'revision' }]) {
      const rejected = await invoke({ fields: new URLSearchParams({ ...attestation, ...overrides }) });
      expect(rejected.init?.status).toBe(400);
      expect(rejected.data).toMatchObject({ state: 'invalid' });
    }
    expect(await audit()).toEqual([]);
  }, 60_000);

  it('attests, saves the exact correction, edits in the composer and deliberately reissues a safe external link', async () => {
    const before = await invoke();
    expect(new Headers(before.init?.headers).get('Cache-Control')).toBe('private, no-store');
    expect(before.data).toMatchObject({ review: { needsCorrection: false, corrections: [],
      citedEvents: [expect.objectContaining({ position: 1 })] },
      candidates: [expect.objectContaining({ position: 61 })] });
    expect(JSON.stringify(before.data)).not.toContain(privatePayload);
    const beforeHtml = await render(before.data, 'en');
    expect(beforeHtml).toContain('Unlinked Gazette correction events');
    expect(beforeHtml).not.toContain('Needs review');
    expect(beforeHtml).toContain('Publish and issue link');
    const published = (await invoke({ fields: new URLSearchParams(publishFields) })).data;
    expect(published).toMatchObject({ state: 'published', shareId: expect.any(String), token: expect.any(String) });
    const { shareId: originalShareId, token: originalToken } = published as { shareId: string; token: string };
    expect((await recipient(originalToken)).data).toMatchObject({ view: 'external' });

    // Browser-supplied identity and return URL are ignored; the recorded actor is the verified session.
    const saved = await invoke({ fields: new URLSearchParams({ ...attestation, userId: observerId, endpoint: '/other-file' }) });
    expect(saved.data).toMatchObject({ state: 'attested' });
    expect(new Headers(saved.init?.headers).get('Cache-Control')).toBe('private, no-store');
    const repeat = await invoke({ fields: new URLSearchParams(attestation) });
    expect(repeat.data).toMatchObject({ state: 'already-attested' });
    expect(await audit()).toEqual([{ oldPosition: 1, correctionPosition: 61, actor: editorId }]);

    const after = await invoke();
    expect(after.data).toMatchObject({ review: { needsCorrection: true, corrections: [
      { oldEvent: { position: 1 }, newEvent: { position: 61 }, proofUrl, reason },
    ] }, candidates: [] });
    expect(JSON.stringify(after.data)).not.toContain('actorUserId');
    expect(JSON.stringify(after.data)).not.toContain(privatePayload);
    expect((await invoke({ brief: legacyBriefId })).data).toMatchObject({ review: { needsCorrection: false } });
    const actor = { userId: editorId, workspaceId, fileId };
    const latest = await listPolicyFileHistoryPage(database, actor, new URLSearchParams());
    expect(latest.page?.events.some(event => event.position === 1)).toBe(false);
    for (const language of ['en', 'fr'] as const) {
      const html = await render(after.data, language, saved.data);
      expect(html).toContain(language === 'fr' ? 'À examiner' : 'Needs review');
      expect(html).toContain(language === 'fr' ? 'Attestation de correction enregistrée.' : 'Correction attestation recorded.');
      expect(html).toContain(language === 'fr' ? 'Trace des corrections attestées' : 'Reviewer-attested correction trace');
      expect(html).toContain(language === 'fr' ? 'Enregistrer la correction dans le dossier' : 'Save correction to file');
      expect(html).not.toContain('value="publish"');
      expect(html).toContain('value="revoke"');
      expect(html).toContain(`/brief?${language === 'fr' ? 'lang=fr&amp;' : ''}revision=${briefId}`);
      for (const position of [1, 61]) {
        const href = new RegExp(`href="([^"]*#policy-file-event-${position})"`, 'u').exec(html)?.[1];
        expect(href).toBeDefined();
        const url = new URL(href!.replaceAll('&amp;', '&'), origin);
        expect(url.searchParams.get('lang')).toBe(language === 'fr' ? 'fr' : null);
        const history = await listPolicyFileHistoryPage(database, actor, url.searchParams);
        expect(history.page?.events[0]?.position).toBe(position);
      }
    }
    expect((await invoke({ fields: new URLSearchParams(publishFields) })).init?.status).toBe(409);
    expect((await recipient(originalToken)).data).toMatchObject({ view: 'correction-needed' });
    const draftBefore = (await composer()).data;
    expect(draftBefore.gazette.map(policyBriefSourceKey)).toEqual([policyBriefSourceKey(source)]);
    await expect(invoke({ session: observer, fields: new URLSearchParams(saveCorrection) })).rejects.toMatchObject({ status: 403 });
    const foreignSave = await invoke({ file: otherFileId, fields: new URLSearchParams(saveCorrection) });
    expect(foreignSave.init?.status).toBe(400);
    expect((await invoke({ fields: new URLSearchParams({ ...saveCorrection, correctionPosition: '60' }) })).init?.status).toBe(400);
    const savedCorrection = await invoke({ fields: new URLSearchParams({
      ...saveCorrection, sourceUrl: 'https://other.example/untrusted', label: 'Browser-supplied replacement',
    }) });
    expect(savedCorrection.data).toEqual({ intent: 'save-correction', state: 'saved' });
    expect((await invoke({ fields: new URLSearchParams(saveCorrection) })).data).toMatchObject({ state: 'already-saved' });
    const draft = (await composer()).data;
    const correctedRef = draft.gazette.find((item: { sourceEvent?: { position: number } }) => item.sourceEvent?.position === 61);
    expect(correctedRef).toMatchObject({ sourceUrl: correctionUrl, sourceEvent: correctionEvent });
    expect(draft.initialSelection.sourceKeys).toEqual([policyBriefSourceKey(source)]);
    const selection = {
      operationId: crypto.randomUUID(), language: 'fr' as const, sourceKeys: [policyBriefSourceKey(correctedRef)],
      noteIds: [], checkKeys: [],
    };
    const next = assemblePolicyBrief({ title: draft.file.title, language: selection.language, sources: [correctedRef], notes: [] });
    const revision = (await composer(new URLSearchParams({
      selection: JSON.stringify(selection), expectedFingerprint: await policyBriefFingerprint(next.text),
      revisionParentId: briefId, revisionReason: 'Retirer la référence originale et citer la correction exacte.',
    }))).data;
    expect(revision).toMatchObject({ state: 'saved', briefId: expect.any(String) });
    const child = { brief: revision.briefId as string };
    const revised = await invoke(child);
    expect(revised.data).toMatchObject({ review: { needsCorrection: false },
      reissueOptions: [expect.objectContaining({ shareId: originalShareId, audience: 'external' })] });
    expect(JSON.stringify(revised.data)).not.toContain(originalToken);
    for (const language of ['en', 'fr'] as const) {
      const html = await render(revised.data, language, undefined, child.brief);
      expect(html).toContain(language === 'fr' ? 'Remplacer un lien de partage antérieur' : 'Replace a prior share link');
      expect(html).toContain(language === 'fr' ? 'Personne ne reçoit de notification' : 'No one is notified');
      const form = /<form[^>]*>(?:(?!<form)[\s\S])*?value="reissue"[\s\S]*?<\/form>/u.exec(html)?.[0];
      expect(form).toBeDefined();
      expect(form).toMatch(/<input(?=[^>]*type="checkbox")(?=[^>]*name="confirmReplacement")(?=[^>]*required="")[^>]*>/u);
      expect(form).toContain(language === 'fr' ? 'Destinataires externes' : 'External recipients');
      expect(form).not.toContain('name="audience"');
      expect(html).toContain('value="publish"');
      expect(html).not.toContain(originalToken);
    }
    const replacement = { intent: 'reissue', originalShareId, lifetimeDays: '30', reviewReason: replacementReason };
    const confirmed = { ...replacement, confirmReplacement: 'yes' };
    expect((await invoke({ ...child, fields: new URLSearchParams(replacement) })).init?.status).toBe(400);
    expect((await invoke({ ...child, fields: new URLSearchParams({ ...confirmed, reviewReason: '  ' }) })).init?.status).toBe(400);
    expect((await invoke({ ...child, fields: new URLSearchParams({ ...confirmed, lifetimeDays: '8' }) })).init?.status).toBe(400);
    const duplicate = new URLSearchParams(confirmed);
    duplicate.append('confirmReplacement', 'yes');
    expect((await invoke({ ...child, fields: duplicate })).init?.status).toBe(400);
    await expect(invoke({ ...child, sameOrigin: false, fields: new URLSearchParams(confirmed) })).rejects.toMatchObject({ status: 403 });
    await expect(invoke({ ...child, session: observer, fields: new URLSearchParams(confirmed) })).rejects.toMatchObject({ status: 403 });
    await expect(invoke({ ...child, workspace: otherWorkspaceId, fields: new URLSearchParams(confirmed) })).rejects.toMatchObject({ status: 404 });
    await expect(invoke({ ...child, file: otherFileId, fields: new URLSearchParams(confirmed) })).rejects.toMatchObject({ status: 404 });
    await expect(invoke({ ...child, fields: new URLSearchParams({ ...confirmed, originalShareId: crypto.randomUUID() }) })).rejects.toMatchObject({ status: 404 });
    expect((await recipient(originalToken)).data).toMatchObject({ view: 'correction-needed' });

    const issued = await invoke({ ...child, fields: new URLSearchParams({ ...confirmed, audience: 'internal' }) });
    expect(issued.data).toMatchObject({ state: 'reissued', token: expect.any(String) });
    expect(new Headers(issued.init?.headers).get('Cache-Control')).toBe('private, no-store');
    const { token: issuedToken } = issued.data as { token: string };
    expect(issuedToken).not.toBe(originalToken);
    const afterReplacement = await invoke(child);
    expect(afterReplacement.data).toMatchObject({ reissueOptions: [], shares: [expect.objectContaining({ audience: 'external' })] });
    expect(JSON.stringify(afterReplacement.data)).not.toContain(issuedToken);
    const issuedHtml = await render(afterReplacement.data, 'fr', issued.data, child.brief);
    expect(issuedHtml).toContain(`${origin}/brief-share/${issuedToken}?lang=fr`);
    expect(issuedHtml).not.toContain(originalToken);
    const replay = await invoke({ ...child, fields: new URLSearchParams(confirmed) });
    expect(replay.init?.status).toBe(409);
    expect(replay.data).not.toHaveProperty('token');

    const newRecipient = await recipient(issuedToken);
    const oldRecipient = await recipient(originalToken);
    expect(newRecipient.data).toMatchObject({ view: 'external', snapshot: { references: [
      expect.objectContaining({ source: expect.objectContaining({ citation: 'Erratum attesté', url: correctionUrl }) }),
    ] } });
    expect(oldRecipient.data).toMatchObject({ view: 'superseded' });
    for (const view of [newRecipient.data, oldRecipient.data]) {
      for (const privateValue of [reason, proofUrl, replacementReason, editorId, originalShareId, issuedToken, originalToken, 'historyCursor', 'sourceEvent']) {
        expect(JSON.stringify(view)).not.toContain(privateValue);
      }
    }
    const actions = (await database.prepare('SELECT action, reason FROM policy_brief_share_audit ORDER BY rowid')
      .all<{ action: string; reason: string | null }>()).results;
    expect(actions.map(row => row.action)).toEqual(['share.published', 'revision.created', 'share.published', 'correction.changed']);
    expect(actions.slice(2).map(row => row.reason)).toEqual([replacementReason, replacementReason]);
    const stored = await database.prepare('SELECT snapshot_json AS snapshot FROM policy_file_saved_brief WHERE id = ?')
      .bind(briefId).first<string>('snapshot');
    expect(stored).toBe(JSON.stringify(snapshot));
  }, 60_000);
});
