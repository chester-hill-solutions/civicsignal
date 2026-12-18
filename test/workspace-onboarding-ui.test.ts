import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { policyCriteriaEditHref, policySetupHref, workspaceMonitoringCopy, workspaceOnboardingState } from '../services/home/app/workspace-copy';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceOnboardingNotice, type WorkspaceOnboardingNoticeKind } from '../services/home/app/workspace-onboarding';

const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');
const filesSource = readFileSync(new URL('../services/home/app/routes/workspace-files.tsx', import.meta.url), 'utf8');
const briefingsSource = readFileSync(new URL('../services/home/app/routes/workspace-briefings.tsx', import.meta.url), 'utf8');
const workspaceId = 'team';

function render(element: ReactElement) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element)).replaceAll('&amp;', '&');
}

function notice(kind: WorkspaceOnboardingNoticeKind, language: 'en' | 'fr', canWrite: boolean,
  extra: { firstFileId?: string; secondary?: { href: string; label: string } } = {}) {
  return render(createElement(WorkspaceOnboardingNotice, { kind, language, workspaceId, canWrite, ...extra }));
}

const copyShape = (block: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(block).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, typeof value]));

describe('first-run and quiet onboarding states', () => {
  const file = (overrides: { latestEventAt?: string | null; languages?: string[]; lanes?: unknown[] } = {}) => ({
    latestEventAt: overrides.latestEventAt ?? null,
    coverage: { configuredLanguages: overrides.languages ?? [], lanes: overrides.lanes ?? [] },
  });

  it('distinguishes no readable files, no criteria, no events and ready or bounded reads', () => {
    expect(workspaceOnboardingState({ fileCount: 0, unreadTotal: 0, files: [], truncated: false })).toBe('first-run');
    expect(workspaceOnboardingState({ fileCount: 1, unreadTotal: 0, files: [file()], truncated: false })).toBe('no-criteria');
    expect(workspaceOnboardingState({ fileCount: 1, unreadTotal: 0, files: [file({ languages: ['en'] })], truncated: false }))
      .toBe('no-events');
    expect(workspaceOnboardingState({ fileCount: 1, unreadTotal: 0,
      files: [file({ latestEventAt: '2026-12-17T12:00:00Z', languages: ['en'] })], truncated: false })).toBe('ready');
    expect(workspaceOnboardingState({ fileCount: 1, unreadTotal: 1, files: [file()], truncated: false })).toBe('ready');
    expect(workspaceOnboardingState({ fileCount: 2, unreadTotal: 0, files: [file()], truncated: true })).toBe('ready');
    expect(workspaceOnboardingState({ fileCount: 1, unreadTotal: 0, files: [], truncated: false })).toBe('ready');
  });

  it('keeps EN and FR monitoring copy in parity without fake data or all-clear claims', () => {
    expect(copyShape(workspaceMonitoringCopy.fr)).toEqual(copyShape(workspaceMonitoringCopy.en));
    for (const block of Object.values(workspaceMonitoringCopy)) {
      for (const text of Object.values(block)) expect(text.trim().length).toBeGreaterThan(0);
    }
    const allCopy = JSON.stringify(workspaceMonitoringCopy);
    expect(allCopy).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
    expect(allCopy).not.toMatch(/sample|example|demo|fake|mock|lorem|placeholder/iu);
    expect(workspaceMonitoringCopy.en.quietBoundary).toContain('stored');
    expect(workspaceMonitoringCopy.en.quietBoundary).toContain('coverage');
    expect(workspaceMonitoringCopy.fr.quietBoundary).toContain('couverture');
  });
});

describe('onboarding notice rendering', () => {
  it.each([
    ['en', 'Set up monitoring in this workspace', 'No policy files are readable for you in this workspace yet',
      '/workspaces/team/files/setup', 'Set up a policy file'],
    ['fr', 'Configurer la surveillance dans cet espace de travail', 'Aucun dossier n’est encore consultable pour vous',
      '/workspaces/team/files/setup?lang=fr', 'Configurer un dossier'],
  ] as const)('gives writers one guided setup action in first-run state (%s)', (language, title, body, href, cta) => {
    const html = notice('first-run', language, true);
    expect(html).toContain(title);
    expect(html).toContain(body);
    expect(html).toContain('href="' + href + '"');
    expect(html).toContain(cta);
    expect(html.match(/href=/gu)).toHaveLength(1);
    expect(html).not.toContain('criteria=edit');
    expect(html).not.toContain('workspace-onboarding-readonly');
  });

  it.each([
    ['en', 'You have read-only access to this workspace. Only a member with policy-file writer access can set up a policy file or change monitoring criteria.'],
    ['fr', 'Vous disposez d’un accès en lecture seule à cet espace de travail. Seul un membre autorisé à modifier les dossiers peut configurer un dossier ou modifier les critères de surveillance.'],
  ] as const)('gives viewers a read-only explanation with no setup action (%s)', (language, readOnly) => {
    const html = notice('first-run', language, false);
    expect(html).toContain(readOnly);
    expect(html).not.toContain('href=');
    expect(html).not.toContain('data-slot="button"');
  });

  it('points no-criteria and no-events writer guidance to the existing file criteria editor', () => {
    const criteria = policyCriteriaEditHref(workspaceId, 'file-1', 'en');
    const noCriteria = notice('no-criteria', 'en', true, { firstFileId: 'file-1' });
    expect(noCriteria).toContain(workspaceMonitoringCopy.en.noCriteriaTitle);
    expect(noCriteria).toContain('href="' + criteria + '"');
    expect(noCriteria).toContain(workspaceMonitoringCopy.en.criteriaCta);
    expect(noCriteria).not.toContain(policySetupHref(workspaceId));
    expect(noCriteria.match(/href=/gu)).toHaveLength(1);

    const noEvents = notice('no-events', 'en', true, { firstFileId: 'file-1' });
    expect(noEvents).toContain(workspaceMonitoringCopy.en.noEventsTitle);
    expect(noEvents).toContain('href="' + criteria + '"');
    expect(noEvents).toContain(workspaceMonitoringCopy.en.reviewSetupCta);
    expect(noEvents).not.toContain(policySetupHref(workspaceId));

    const french = notice('no-criteria', 'fr', true, { firstFileId: 'file-1' });
    expect(french).toContain('href="' + policyCriteriaEditHref(workspaceId, 'file-1', 'fr') + '"');
    expect(french).toContain('Modifier les termes de surveillance');
  });

  it('shows read-only copy instead of criteria actions for viewers', () => {
    for (const kind of ['no-criteria', 'no-events'] as const) {
      const html = notice(kind, 'en', false, { firstFileId: 'file-1' });
      expect(html).not.toContain('criteria=edit');
      expect(html).not.toContain('href=');
      expect(html).toContain(workspaceMonitoringCopy.en.viewerReadOnly);
    }
  });

  it('keeps Files empty state free of a second setup action and explains the existing header action', () => {
    const writer = notice('files-empty', 'en', true);
    expect(writer).toContain(workspaceMonitoringCopy.en.filesEmptyTitle);
    expect(writer).toContain(workspaceMonitoringCopy.en.filesWriterHint);
    expect(writer).not.toContain('<a ');
    expect(writer).not.toContain('href=');
    const viewer = notice('files-empty', 'fr', false);
    expect(viewer).toContain(workspaceMonitoringCopy.fr.viewerReadOnly);
    expect(viewer).not.toContain('href=');
  });

  it('points empty Briefings at the same guided setup path for writers and keeps browse navigation', () => {
    const writer = notice('briefings-empty', 'en', true,
      { secondary: { href: '/workspaces/team/files', label: 'Browse policy files' } });
    expect(writer).toContain(workspaceMonitoringCopy.en.briefingsEmptyTitle);
    expect(writer).toContain('href="' + policySetupHref(workspaceId) + '"');
    expect(writer).toContain('Set up a policy file');
    expect(writer).toContain('href="/workspaces/team/files"');
    expect(writer.match(/href=/gu)).toHaveLength(2);

    const frenchViewer = notice('briefings-empty', 'fr', false,
      { secondary: { href: '/workspaces/team/files?lang=fr', label: 'Parcourir les dossiers' } });
    expect(frenchViewer).toContain(workspaceMonitoringCopy.fr.viewerReadOnly);
    expect(frenchViewer).not.toContain('/files/setup');
    expect(frenchViewer).toContain('href="/workspaces/team/files?lang=fr"');
  });

  it('wires the Files and Briefings empty surfaces and uses token-based wrapping styles', () => {
    expect(filesSource).toContain('<WorkspaceOnboardingNotice kind="files-empty" language={language}');
    expect(filesSource).toContain('workspaceId={workspace.id} canWrite={workspace.canWritePolicy}');
    expect(filesSource).toContain('id="create-policy-file"');
    expect(filesSource).toContain('to={localeHref(policySetupHref(workspace.id), language)}');
    expect(briefingsSource).toContain('canWritePolicy: gate.canWritePolicy');
    expect(briefingsSource).toContain('<WorkspaceOnboardingNotice kind="briefings-empty" language={language} workspaceId={workspaceId}');
    expect(briefingsSource).toContain('canWrite={canWritePolicy}');
    expect(briefingsSource).toContain('secondary={{ href: localeHref(workspaceFilesHref(workspaceId), language), label: t.files }}');
    expect(homeCss).toContain('.workspace-onboarding {');
    expect(homeCss).toContain('overflow-wrap: anywhere');
    expect(homeCss).toContain('var(--border)');
    expect(homeCss).toContain('var(--muted-foreground)');
    expect(homeCss).toContain('var(--ring)');
    expect(homeCss).toContain('min-block-size: 2.75rem');
  });
});
