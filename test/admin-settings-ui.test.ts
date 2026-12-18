import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The tooling TypeScript config has no JSX; Vitest transforms the editor, checked by typecheck:app.
import { AdminSettingsControls } from '../services/home/app/admin-settings-controls';
import type { ControlLoaderData } from '../services/home/app/admin-settings-controls.server';
import { DEFAULT_NOTIFICATION_POLICY, UNCONFIGURED_QUALIFICATION_EXPECTATION, type QualificationExpectation } from '../src/admin/settings';
import { workspaceCapabilities } from '../src/web/workspace-role-policy';
import type { WorkspaceCapabilityMatrix } from '../src/admin/rbac-templates.server';

const routeSource = readFileSync(new URL('../services/home/app/routes/admin-settings.tsx', import.meta.url), 'utf8');
const shellSource = readFileSync(new URL('../services/home/app/admin-shell.tsx', import.meta.url), 'utf8');
const controlsSource = readFileSync(new URL('../services/home/app/admin-settings-controls.tsx', import.meta.url), 'utf8');

function section(source: string, start: string, end: string) {
  const startAt = source.indexOf(start);
  const endAt = source.indexOf(end, startAt + start.length);
  if (startAt < 0 || endAt < 0) throw new Error(`Missing source boundary: ${start}`);
  return source.slice(startAt, endAt);
}

describe('admin source-lane settings UI contract', () => {
  const loaderSource = section(routeSource, 'export async function loader', 'function actionError');
  const actionSource = section(routeSource, 'export async function action', 'export function shouldRevalidate');

  it('requires authenticated staff on both reads and mutations before accessing settings', () => {
    expect(routeSource.match(/createAppAuth\(env\)\.requireStaff\(request, url\)/gu)).toHaveLength(2);
    expect(loaderSource.indexOf('requireStaff')).toBeLessThan(loaderSource.indexOf('createRuntimeSettings'));
    expect(actionSource.indexOf('requireStaff')).toBeLessThan(actionSource.indexOf('createRuntimeSettings'));
    expect(actionSource).toContain('user.id');
  });

  it('uses the source-lane contract, preview, expected version, apply, and service rollback only', () => {
    expect(loaderSource).toContain('settings.getEffective()');
    expect(loaderSource).toContain('settings.listAudit({ key: selected.id })');
    expect(actionSource).toContain('settings.preview(patch)');
    expect(actionSource).toContain('settings.apply(user.id, patch, { expectedVersion, reason })');
    expect(actionSource).toContain('settings.rollback(user.id,');
    expect(actionSource).toContain('latestVersion(settings, laneId) !== expectedVersion');
    expect(routeSource).not.toContain('database.prepare(');
    expect(routeSource).not.toContain('name="secret"');
    expect(routeSource).not.toContain('name="token"');
    expect(routeSource).not.toContain('name="credential"');
  });

  it('derives optimistic versions from the maximum audit version, independent of timestamp ordering', () => {
    expect(routeSource).toContain('return audit.reduce((latest, row) => Math.max(latest, row.version), 1);');
    expect(routeSource).toContain('return maximumVersion(await settings.listAudit({ key: laneId }));');
    expect(loaderSource).toContain('version: maximumVersion(auditRows)');
    expect(routeSource).not.toContain('auditRows[0]?.version');
    expect(routeSource).not.toContain('audit[0]?.version');
  });

  it('rejects unknown rollback keys before calling the generic rollback service', () => {
    const rollbackSource = section(actionSource, "if (intent === 'rollback')", "if (intent !== 'preview' && intent !== 'apply')");
    expect(rollbackSource).toContain('DEFAULT_RUNTIME_SETTINGS.sourceLanes.some(lane => lane.id === laneId)');
    expect(rollbackSource.indexOf('DEFAULT_RUNTIME_SETTINGS.sourceLanes.some'))
      .toBeLessThan(rollbackSource.indexOf('settings.rollback(user.id,'));
    expect(rollbackSource).toContain("new RuntimeSettingsError('not-found')");
  });

  it('submits the page version with rollback and passes it through to the service', () => {
    const rollbackSource = section(actionSource, "if (intent === 'rollback')", "if (intent !== 'preview' && intent !== 'apply')");
    expect(rollbackSource).toContain("const expectedVersion = Number(form.get('expectedVersion'))");
    expect(rollbackSource).toContain('settings.rollback(user.id, { key: laneId, toVersion, expectedVersion, reason })');
    // The editor and both rollback forms bind to the page's current version.
    expect(routeSource.match(/name="expectedVersion" value=\{version\}/gu)).toHaveLength(3);
  });

  it('surfaces stale and invalid errors without exposing raw exceptions', () => {
    expect(routeSource).toContain("error.code === 'stale-version' || error.code === 'conflict'");
    expect(routeSource).toContain("{ state: 'conflict' }");
    expect(routeSource).toContain("{ state: 'error', code: 'unavailable' }");
    expect(routeSource).toContain('role={message.role}');
    expect(routeSource).not.toContain('error.message');
  });

  it('renders only allowlisted lane snapshots with readable actor, reason, time and rollback history', () => {
    expect(routeSource).toContain('sourceLaneSchema.safeParse(value)');
    expect(routeSource).toContain('entry.actorUserId');
    expect(routeSource).toContain('entry.reason');
    expect(routeSource).toContain('entry.createdAt');
    expect(routeSource).toContain('snapshotSummary(entry.before, language)');
    expect(routeSource).toContain('snapshotSummary(entry.after, language)');
    expect(routeSource).toContain('settings.rollback(user.id,');
    expect(routeSource).not.toContain('JSON.stringify(entry');
  });

  it('labels source-lane settings and brief defaults in EN/FR, with accessible states and admin navigation', () => {
    expect(routeSource).toContain('Source-lane settings');
    expect(routeSource).toContain('Paramètres des voies de source');
    expect(routeSource).toContain('Brief sharing defaults');
    expect(routeSource).toContain('Paramètres par défaut du partage de notes');
    expect(routeSource).toContain('role="status"');
    expect(routeSource).toContain('role="alert"');
    expect(routeSource).toContain('aria-busy=');
    expect(routeSource).toContain("<Input id={");
    expect(routeSource).toContain('<NativeSelect id=');
    expect(shellSource).toContain("localeHref('/admin/settings', language)");
    expect(shellSource).toContain("settings: 'Settings'");
    expect(shellSource).toContain("settings: 'Paramètres'");
  });

  it('limits brief defaults to the platform document and confirms previewed values at the same version', () => {
    expect(routeSource).toContain("group: 'brief-sharing', scope: { type: 'platform' }, key: 'defaults'");
    expect(actionSource).toContain('changeBriefDefaults(settings, user.id, form, headers)');
    expect(routeSource).toContain('settings.previewDocument(briefDefaultsIdentity, candidate.data)');
    expect(routeSource).toContain('settings.applyDocument(actor, briefDefaultsIdentity, candidate.data, { expectedVersion, reason })');
    expect(routeSource).toContain('settings.rollbackDocument(actor, briefDefaultsIdentity,');
    expect(routeSource).toContain('name="expectedVersion" value={result.expectedVersion}');
    expect(routeSource).toContain('name="lifetimeDays" value={result.lifetimeDays}');
  });
});

describe('runtime gate and built-in template settings UI', () => {
  async function render(view: ControlLoaderData, language: 'en' | 'fr' = 'en') {
    const handler = createStaticHandler([{
      path: '/admin/settings',
      Component: () => createElement(AdminSettingsControls, { view, language, lane: 'gazette.refresh', navigating: false }),
    }]);
    const context = await handler.query(new Request('https://civic.example/admin/settings'));
    if (context instanceof Response) throw new Error('Expected static settings route context');
    return renderToStaticMarkup(createElement(StaticRouterProvider, {
      router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
    }));
  }

  it('shows the exact selected workspace and version before editing, without an unreviewed apply action', async () => {
    const html = await render({ state: 'ready', restore: [], selected: {
      control: 'workspace-gate', scopeId: 'EXACT-Alpha', workspaceName: 'Alpha Québec',
      version: 1, persisted: false, value: { plan: 'enterprise' }, audit: [],
    } }, 'fr');
    expect(html).toContain('Alpha Québec · EXACT-Alpha');
    expect(html).toContain('Version actuelle');
    expect(html).toContain('Les paramètres initiaux');
    expect(html).toContain('Aucun changement enregistré pour cette portée.');
    expect(html).toContain('value="preview"');
    expect(html).not.toContain('value="apply"');
    expect(html).not.toContain('value="rollback"');
  });

  it('shows the invalid workspace request without silently opening a different scope', async () => {
    const html = await render({ state: 'error', code: 'not-found', requestedControl: 'workspace-gate', requestedId: 'Missing-ID' });
    expect(html).toContain('Missing-ID');
    expect(html).toContain('role="alert"');
    expect(html).toContain('No changes were made.');
    expect(html).not.toContain('name="candidate"');
  });

  it('shows unsafe owner history, locks recovery permissions on in the repair draft, and disables unsafe restore', async () => {
    const enabled = Object.fromEntries(workspaceCapabilities.map(capability => [capability, true])) as WorkspaceCapabilityMatrix;
    const unsafe = { ...enabled, 'workspace.read': false, 'workspace.members.manage': false, 'workspace.roles.manage': false };
    const html = await render({ state: 'ready', selected: {
      control: 'template', scopeId: 'owner', value: unsafe, version: 3,
      audit: [{ id: 'legacy', action: 'template.changed', actorUserId: 'staff', reason: 'Legacy settings',
        version: 2, createdAt: 1_700_000_000_000, before: enabled, after: unsafe }],
    }, restore: [{ selection: 'after:legacy', version: 2, value: unsafe }] });
    expect(html).toContain('The current template lacks required owner safeguards.');
    for (const capability of ['workspace.read', 'workspace.members.manage', 'workspace.roles.manage']) {
      expect(html).toContain(`${capability} · Locked`);
      expect(html).toContain(`&quot;${capability}&quot;:true`);
      expect(html).toContain(`&quot;${capability}&quot;: false`);
    }
    expect(html).toContain('Legacy settings');
    expect(html).toMatch(/<option(?=[^>]* value="after:legacy")(?=[^>]* disabled="")[^>]*>Version 2 · Cannot restore/u);
    expect(html).not.toContain('workspace.policy.write · Locked');
  });

  it.each([
    ['en', 'Notification policy', 'Daily cap', 'Meeting moved', 'Policy quiet hours', 'Preview only', 'Reason (required)'],
    ['fr', 'Politique de notification', 'Plafond quotidien', 'Réunion déplacée', 'Heures de tranquillité', 'Aperçu uniquement', 'Motif (obligatoire)'],
  ] as const)('renders the %s notification settings and policy-only readback', async (language, heading, cap, event, quiet, mode, reason) => {
    const value = { ...DEFAULT_NOTIFICATION_POLICY, dailyCap: 2 };
    const html = await render({ state: 'ready', selected: {
      control: 'notifications', scopeId: '', version: 2, persisted: true, value,
      audit: [{ id: 'policy-1', actorUserId: 'staff', reason: 'Local policy', action: 'setting.changed',
        version: 2, createdAt: 1_700_000_000_000, before: DEFAULT_NOTIFICATION_POLICY, after: value }],
    }, restore: [{ selection: 'before:policy-1', version: 1, value: DEFAULT_NOTIFICATION_POLICY }] }, language);
    for (const phrase of [heading, cap, event, quiet, mode, reason, 'Local policy']) expect(html).toContain(phrase);
    expect(html).toMatch(/<label for="([^"]+-cap)">[^<]+<\/label><p id="([^"]+)">[^<]+<\/p><input(?=[^>]*id="\1")(?=[^>]*aria-describedby="\2")/u);
    expect(html).toContain('value="preview"');
    expect(html).toContain('value="rollback"');
    expect(html).not.toContain('value="apply"');
    expect(html).not.toMatch(/name="(?:digestMode|deliveryEnabled|providerEnabled|preferences)"/u);
    expect(html).toContain('&quot;deliveryEnabled&quot;:false');
    expect(html).toContain('&quot;providerEnabled&quot;:false');
  });

  it.each([
    ['en', 'Configured', 'Unconfigured', 'Not monitored', 'Qualification evidence is missing', 'Narrative evidence', 'Declared job cron'],
    ['fr', 'Configuré', 'Non configuré', 'Non surveillé', 'Preuves de qualification manquantes', 'Éléments de preuve descriptifs', 'Cron déclaré de la tâche'],
  ] as const)('renders %s exact qualification configuration independently of evidence', async (
    language, configured, unconfigured, notMonitored, missing, narrative, localCron,
  ) => {
    for (const [status, statusLabel] of [['configured', configured], ['unconfigured', unconfigured], ['not-monitored', notMonitored]] as const) {
      const value: QualificationExpectation = status === 'configured' ? {
        configurationStatus: status, expectedSchedule: '15 9 * * SAT', timeZone: 'America/Toronto',
        graceMinutes: 30, lateAfterMinutes: 60, gapAfterMinutes: 120, owner: 'Operator',
        evidence: 'Narrative fixture only', rationale: 'Local review', effectiveAt: '2026-12-19T09:15:00-05:00',
      } : { ...UNCONFIGURED_QUALIFICATION_EXPECTATION, configurationStatus: status };
      const html = await render({ state: 'ready', restore: [], selected: {
        control: 'qualification', scopeId: '["gazette-part-ii","gazette.refresh",null,"fr"]',
        qualificationScope: { type: 'qualification', sourceId: 'gazette-part-ii', jobId: 'gazette.refresh', partition: null, language: 'fr' },
        declaredCrons: ['0 14 * * SAT'], version: 2, persisted: true, audit: [], value,
      }, qualificationOptions: { sources: ['gazette-part-ii'], jobs: ['gazette.refresh'] } }, language);
      expect(html).toContain(`${statusLabel}</p>`);
      expect(html).toContain(missing);
      expect(html).toContain(localCron);
      expect(html).toContain('<code>0 14 * * SAT</code>');
      expect(html).toContain('<datalist');
      expect(html).toContain('null,&quot;fr&quot;]');
      expect(html).not.toContain('value="apply"');
      if (status === 'configured') {
        expect(html).toContain(narrative);
        expect(html).toContain('Narrative fixture only');
        expect(html).toContain('15 9 * * SAT');
        expect(html).toMatch(/<label for="([^"]+-evidence)">[^<]+<\/label><textarea[^>]*id="\1"/u);
      } else {
        expect(html).not.toContain('<textarea');
      }
    }
  });

  it('isolates a reviewed form across scopes and separates configuration changes from the read-only example', () => {
    expect(controlsSource).toContain('key={JSON.stringify([scope, scopeId])}');
    expect(controlsSource).toContain('result.control === selected.control && result.scopeId === selected.scopeId');
    expect(controlsSource).toContain('result.expectedVersion === selected.version');
    expect(controlsSource).toContain('JSON.stringify(preview.candidate)');
    expect(controlsSource).toContain('name="receipt" value={preview.receipt}');
    expect(controlsSource).toContain('do not show every workspace or member');
    expect(controlsSource).toContain('Read-only example for this workspace');
    expect(controlsSource).not.toContain('name="toVersion"');
  });

  it('checks the POST Origin before reading submitted settings and refreshes stale controls', () => {
    const actionSource = section(routeSource, 'export async function action', 'export function shouldRevalidate');
    const originCheck = actionSource.indexOf("request.headers.get('Origin') !== url.origin");
    expect(originCheck).toBeGreaterThan(actionSource.indexOf('requireStaff'));
    expect(originCheck).toBeLessThan(actionSource.indexOf('request.formData()'));
    expect(routeSource).toContain("if (result?.state === 'control-conflict') return true;");
  });
});
