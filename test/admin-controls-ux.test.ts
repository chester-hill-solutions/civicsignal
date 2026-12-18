import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
// @ts-expect-error The tooling TypeScript config has no JSX; Vitest transforms the component, checked by typecheck:app.
import { AdminWorkspaceCredentials, type CredentialLoaderData } from '../services/home/app/admin-workspace-credentials';
import { workspaceCapabilities } from '../src/web/workspace-role-policy';

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

describe('workspace control screen UX contracts', () => {
  it('keeps the current workspace location visible in the narrow rail summary without reordering links', () => {
    const scope = source('services/home/app/routes/workspace-scope.tsx')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(scope).toContain("const { pathname } = useLocation();");
    expect(scope).toContain('const currentDestination = destinations.find');
    expect(scope).toContain('{currentDestination && <span className="muted font-normal">· {t[currentDestination.key]}</span>}');
    expect(scope).toContain('<span>{t.navigation}</span>');
    expect(scope).toContain('<NavLink to={localeHref(href, language)} end>');
    expect(scope.match(/<nav\b/g)).toHaveLength(1);
    expect(scope).toContain("en: { navigation: 'Workspace navigation'");
    expect(scope).toContain("fr: { navigation: 'Navigation de l’espace de travail'");
  });

  it('lets members copy a one-time invitation link and explains member roles in EN and FR', () => {
    const members = source('services/home/app/routes/workspace-members.tsx');
    for (const text of [
      "copyLink: 'Copy invitation link'", "linkCopied: 'Link copied.'", "linkCopyFailed: 'Select the link and copy it manually.'",
      "copyLink: 'Copier le lien d’invitation'", "linkCopied: 'Lien copié.'",
      "linkCopyFailed: 'Sélectionnez le lien et copiez-le manuellement.'",
      "membersList: 'Current members'", "membersList: 'Membres actuels'",
      "roleHint: 'The role sets what this person can do in this workspace.'",
      'navigator.clipboard.writeText(link)',
      '<h2>{t.membersList}</h2>',
    ]) expect(members).toContain(text);
    expect(members).toContain('aria-describedby={`${id}-role-hint`}');
    expect(members).toContain('<div className="workspace-invite-link" role="status">');
    expect(members).toMatch(/if \(!result\) return null;\s*return <p className="workspace-feedback" role="status">/);
  });

  it('names workspace capabilities in EN and FR and links the roles and members screens both ways', () => {
    const roles = source('services/home/app/routes/workspace-roles.tsx');
    const members = source('services/home/app/routes/workspace-members.tsx');
    for (const capability of workspaceCapabilities) expect(roles).toContain(`'${capability}':`);
    for (const text of [
      "membersLink: 'Back to members'", "membersLink: 'Retour aux membres'",
      "capabilities: {", "'workspace.policy.write': 'Edit policy files and notes'",
      "'workspace.policy.write': 'Modifier les dossiers et les notes'",
      'function capabilityLabel(id: string, language: Language)',
      'capabilityLabel(capability.id, language)',
      'localeHref(`${workspacePath}/members`, language)',
      'if (!result) return null;',
      '<Table data-control-table aria-label={t.roles}>',
      '<Table data-control-table aria-label={t.auditTitle}>',
    ]) expect(roles).toContain(text);
    expect(members).toContain('localeHref(`${workspacePath}/roles`, language)');
  });

  it('focuses the one-time API key reveal panel and labels dense key cells for narrow screens', () => {
    const keys = source('services/home/app/routes/workspace-keys.tsx');
    for (const text of [
      'const heading = useRef<HTMLHeadingElement>(null);',
      'useEffect(() => { heading.current?.focus(); }, []);',
      'ref={heading} tabIndex={-1}',
      'aria-describedby={`${id}-once`}',
      'key={shown.id}', 'key={rotated.key.id}',
      "securityNote: 'The full key is shown once when created or rotated. After that, only its prefix is listed.'",
      "securityNote: 'La clé complète n’est affichée qu’une fois à la création ou au renouvellement. Ensuite, seul son préfixe est indiqué.'",
      '<Table data-control-table aria-label={t.tableTitle}>',
      'data-label={t.colPrefix}', 'data-label={t.colKind}', 'data-label={t.colStatus}',
      'data-label={t.colCreated}', 'data-label={t.colExpires}', 'data-label={t.colLastUsed}', 'data-label={t.actions}',
      'return <p className="workspace-feedback" role="status">{message}</p>;',
    ]) expect(keys).toContain(text);
    expect(keys.match(/reveal\.rawKey/gu)).toHaveLength(2);
  });

  it('uses touch targets, selection announcements and readable wide tables on admin overview and pipelines', () => {
    const overview = source('services/home/app/admin-overview.tsx');
    for (const text of [
      "import './pipeline-catalogue.css';",
      "showingDetails: 'Showing run details for'", "showingDetails: 'Détails affichés pour'",
      'const activeFilters = Boolean(query || environment || health);',
      "setSelected('');",
      '</header>\n        {selected && current && <p className="sr-only" role="status">{t.showingDetails}',
      'size="touch" aria-label={t.search}',
      '<NativeSelect size="touch" aria-label={t.environment}',
      '<NativeSelect size="touch" aria-label={t.status}',
      '<Table data-control-table aria-labelledby="runs-title">',
      'data-label={t.status}', 'data-label={t.attempt}', 'data-label={t.verified}',
      '{activeFilters && <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}',
    ]) expect(overview).toContain(text);
    expect(overview.match(/size="touch"/gu)?.length).toBeGreaterThanOrEqual(4);

    const pipelines = source('services/home/app/routes/admin-pipelines.tsx');
    expect(pipelines).toContain('{!available && <div role="alert" data-catalogue="banner">');
    expect(pipelines).toContain('{activeFilters && <Button variant="outline" size="touch" onPress={clearFilters}>{t.clear}</Button>}');
  });

  it('stacks dense control tables into labelled cards and keeps banner retry links tappable', () => {
    const css = source('services/home/app/pipeline-catalogue.css');
    expect(css).toContain('@container (width < 36rem)');
    expect(css).toContain("[data-slot='table-container'] table[data-control-table]");
    expect(css).toContain("content: attr(data-label)");
    expect(css).toContain("[data-control-table] .pipeline-link { min-block-size: 2.75rem; }");
    expect(css).toContain("[data-catalogue='banner'] a { display: inline-flex; align-items: center; min-block-size: 2.75rem;");
    for (const path of [
      'services/home/app/routes/workspace-roles.tsx', 'services/home/app/routes/workspace-keys.tsx',
      'services/home/app/admin-overview.tsx', 'services/home/app/routes/admin-settings.tsx',
    ]) expect(source(path)).toContain("pipeline-catalogue.css';");
  });

  it('adds focus and retry feedback to admin settings, controls and credential actions without exposing secrets', () => {
    const settings = source('services/home/app/routes/admin-settings.tsx');
    for (const text of [
      "retry: 'Try again'", "retrying: 'Reloading…'", "retry: 'Réessayer'", "retrying: 'Rechargement…'",
      'const revalidator = useRevalidator();', 'onPress={() => revalidator.revalidate()}',
      'const previewHeading = useRef<HTMLHeadingElement>(null);', 'const feedback = useRef<HTMLParagraphElement>(null);',
      'ref={previewHeading} tabIndex={-1}', 'ref={feedback} tabIndex={-1}',
      '<Table data-control-table aria-label={t.auditHeading}>',
      'data-label={t.actor}', 'data-label={t.auditAction}', 'data-label={t.auditReason}', 'data-label={t.time}',
      'data-label={t.rollback}',
      'key={loaderData.credentials.selectedId ?? \'none\'}',
    ]) expect(settings).toContain(text);
    expect(settings).toContain('role={message.role}');

    const controls = source('services/home/app/admin-settings-controls.tsx');
    for (const text of [
      'const previewHeading = useRef<HTMLHeadingElement>(null);',
      'const successSummary = useRef<HTMLParagraphElement>(null);',
      'if (preview) previewHeading.current?.focus();',
      'successSummary.current?.focus()',
      '<Table data-control-table aria-label={label}>',
      'data-label={index === 0 ? t.before : t.after}',
      'const errorAlert = useRef<HTMLParagraphElement>(null);',
      'ref={errorAlert} tabIndex={-1}',
    ]) expect(controls).toContain(text);

    const credentials = source('services/home/app/admin-workspace-credentials.tsx');
    for (const text of [
      "secretLabel: 'Encrypted secret', secretPresent: 'Present', secretMissing: 'Missing'",
      "secretLabel: 'Secret chiffré', secretPresent: 'Présent', secretMissing: 'Absent'",
      '<dt>{t.secretLabel}</dt><dd>{status.secretPresent ? t.secretPresent : t.secretMissing}</dd>',
      'const previewHeading = useRef<HTMLHeadingElement>(null);',
      'const successMessage = useRef<HTMLParagraphElement>(null);',
      'const errorMessage = useRef<HTMLParagraphElement>(null);',
      'ref={previewHeading} tabIndex={-1}', 'ref={successMessage} tabIndex={-1}', 'ref={errorMessage} tabIndex={-1}',
      '<Table data-control-table aria-label={t.auditHeading}>',
      'data-label={t.action}', 'data-label={t.reasonColumn}', 'data-label={t.prefix}',
    ]) expect(credentials).toContain(text);
    expect(credentials).not.toContain('rawKey');
    expect(credentials).not.toMatch(/name="(?:secret|key|token|credentialValue)"/u);
  });
});

describe('credential metadata readback', () => {
  const data: CredentialLoaderData = {
    available: true, workspaces: [{ id: 'ws-1', name: 'Alpha' }], selectedId: 'ws-1', error: null,
    status: {
      workspaceId: 'ws-1', workspaceName: 'Alpha', version: 2, status: 'active',
      apiKeyId: 'key-1', displayPrefix: 'sk_live_alpha', updatedBy: 'staff-1',
      updatedAt: 1_700_000_000_000, reason: 'Initial retrieval key', secretPresent: true,
      vaultUpdatedAt: '2026-12-01T12:00:00.000Z', vaultLastUsedAt: null,
      audit: [{
        id: 'audit-1', action: 'credential.issued', actorUserId: 'staff-1', reason: 'Initial retrieval key',
        apiKeyId: 'key-1', previousApiKeyId: null, displayPrefix: 'sk_live_alpha', version: 1,
        createdAt: 1_700_000_000_000,
      }],
    },
  };

  async function render(language: 'en' | 'fr') {
    const handler = createStaticHandler([{
      path: '/admin/settings',
      Component: () => createElement(AdminWorkspaceCredentials, { data, lane: 'gazette.refresh', language, navigating: false }),
    }]);
    const context = await handler.query(new Request('https://civic.example/admin/settings'));
    if (context instanceof Response) throw new Error('Expected static settings route context');
    return renderToStaticMarkup(createElement(StaticRouterProvider, {
      router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
    }));
  }

  it.each([
    { language: 'en', secretLabel: 'Encrypted secret', present: 'Present', auditHeading: 'Credential audit history', issued: 'Issued', actor: 'Actor' },
    { language: 'fr', secretLabel: 'Secret chiffré', present: 'Présent', auditHeading: 'Historique des identifiants', issued: 'Émis', actor: 'Auteur' },
  ] as const)('renders $language credential metadata, audit labels and no secret value', async ({
    language, secretLabel, present, auditHeading, issued, actor,
  }) => {
    const html = await render(language);
    expect(html).toContain(`<dt>${secretLabel}</dt><dd>${present}</dd>`);
    expect(html).toContain(auditHeading);
    expect(html).toContain(issued);
    expect(html).toContain(`data-label="${actor}"`);
    expect(html).toContain('data-control-table');
    expect(html).not.toMatch(/name="(?:secret|rawKey|token)"/u);
    expect(html).not.toContain('rawKey');
  });
});
