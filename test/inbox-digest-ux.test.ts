import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { WorkspaceDigestItem, WorkspaceDigestPreview as DigestPreviewData } from '../src/web/workspace-inbox.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceDigestPreview, workspaceDigestCopy } from '../services/home/app/workspace-digest-preview';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceOnboardingNotice } from '../services/home/app/workspace-onboarding';
import { workspaceMonitoringCopy, workspaceSourceDateLabel, workspaceSourceLabel } from '../services/home/app/workspace-copy';

const homeSource = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');
const digestSource = readFileSync(new URL('../services/home/app/workspace-digest-preview.tsx', import.meta.url), 'utf8');
const onboardingSource = readFileSync(new URL('../services/home/app/workspace-onboarding.tsx', import.meta.url), 'utf8');
const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');
const copySource = readFileSync(new URL('../services/home/app/workspace-copy.ts', import.meta.url), 'utf8');

const workspaceId = 'team';
const fileId = 'fiscal-file';
const coverage = { files: [], fileCount: 0, filesTruncated: false, coverageTruncated: false };
const ready = { state: 'ready', groups: [], limit: 20, truncated: false, coverageLimited: false,
  digestMode: 'preview-only', deliveryEnabled: false, providerEnabled: false } satisfies DigestPreviewData;
const cursor = { workspaceId, fileId, matchHighWater: 13, highWater: 66, afterPosition: 12, filters: {}, filterKey: 'fixture' };
const item = {
  eventId: 'event-11', position: 11, source: 'gazette', language: 'fr', eventKind: 'corrected',
  sourceDate: { value: '2026-12-10', precision: 'day' }, firstObservedAt: '2026-12-16T22:30:00Z',
  sourceUrl: 'https://source.example/notice?edition=fr&revision=3#text', nativeId: 'notice-2026',
  revisionFingerprint: 'stored-revision-3', historyCursor: cursor,
} satisfies WorkspaceDigestItem;

function render(element: ReactElement) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element)).replaceAll('&amp;', '&');
}

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function rule(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(escaped + '\\s*\\{([^}]*)\\}', 'u').exec(css);
  return match?.[1] ?? '';
}

describe('Inbox hierarchy, state clarity and 320px readability', () => {
  it('keeps personal unread state distinct from shared workflow and labels metadata for scanning', () => {
    const itemSource = homeSource.slice(homeSource.indexOf('function InboxItem('), homeSource.indexOf('function InboxFileGroup('));
    expect(itemSource).toContain('<div className="workspace-inbox-item-head">');
    expect(itemSource).toContain('<span className="workspace-inbox-item-state"><StatusBadge tone="action">{t.unreadForYou}</StatusBadge></span>');
    expect(itemSource.indexOf('{t.unreadForYou}')).toBeLessThan(itemSource.indexOf('<PolicyFileWorkflow'));
    expect(itemSource).toContain('<dl className="workspace-inbox-meta" id={id}>');
    for (const label of ['t.sourceLabel', 't.languageLabel', 't.published', 't.firstObserved']) {
      expect(itemSource).toContain('<dt>{' + label + '}</dt>');
    }
    // The file title lives once in the group heading, not repeated per item.
    expect(itemSource).not.toContain('t.fileLabel');
    expect(itemSource).not.toContain('item.fileTitle');
    expect(itemSource).toContain('item.firstObservedAt');
    expect(itemSource).toContain('workspaceSourceLabel(item.source, language, t.unknownSource)');
    expect(itemSource).toContain('workspaceSourceDateLabel(date, language)');
    expect(itemSource).toContain('t.languages[item.language]');
    expect(itemSource).not.toContain('item.language.toUpperCase()');
    expect(itemSource).not.toContain('item.sourceDate.value}</time>');
  });

  it('keeps coverage gap rows scannable with a labelled details disclosure for lanes and terms', () => {
    const coverageSource = homeSource.slice(homeSource.indexOf('function CoverageRow('), homeSource.indexOf('function CoverageGaps('));
    const detailsAt = coverageSource.indexOf('<details className="workspace-coverage-details">');
    expect(detailsAt).toBeGreaterThanOrEqual(0);
    const inlineCoverage = coverageSource.slice(coverageSource.indexOf('return <li'), detailsAt);
    // Missing-language warnings stay visible inline; lane detail and terms fold.
    expect(inlineCoverage).toContain('t.unconfiguredLanguages(unconfiguredLanguages)');
    expect(inlineCoverage).toContain('t.missingLanguages(coverage.missingLanguages)');
    const details = coverageSource.slice(detailsAt);
    expect(details).toContain('<summary>{t.coverageDetails}</summary>');
    expect(details).toContain('laneLine(lane, language)');
    expect(details).toContain('t.configuredLanguages(coverage.configuredLanguages)');
    expect(details).toContain('t.addTerms');
    expect(details).toContain('monitoring.readOnlyTerms');
    const summary = rule(homeCss, '.workspace-coverage-details > summary');
    expect(summary).toContain('min-block-size: 2.75rem');
    expect(summary).toContain('min-inline-size: 2.75rem');
    expect(summary).toContain('overflow-wrap: anywhere');
    expect(homeCss).toContain('.workspace-coverage-details > summary:focus-visible');
    expect(homeCss).toContain('outline: 2px solid var(--ring)');
  });

  it('keeps file groups and the unread list labelled for assistive tech without moving counts', () => {
    const groupSource = homeSource.slice(homeSource.indexOf('function InboxFileGroup('), homeSource.indexOf('function UnreadInbox('));
    expect(groupSource).toContain('const headingId = useId();');
    expect(groupSource).toContain('aria-labelledby={headingId}');
    expect(groupSource).toContain('t.fileUnread(file.unreadCount)');
    expect(groupSource).toContain('t.fileCountUnavailable');
    expect(groupSource).not.toContain('t.fileOutsidePreview');
    expect(homeSource).toContain('t.filesNotOnPage(unreadFilesNotOnPage)');
    expect(homeSource).toContain('<ul className="workspace-editorial-list" role="list" aria-label={t.unreadListLabel}>');
    expect(homeSource).toContain('t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)');
    expect(homeSource).toContain('t.coverageSummary(gapCount, notCheckedCount, notMonitoredCount, unknownCount)');
    expect(homeSource).toContain('workspace-watch-summary workspace-home-summary');
  });

  it('marks paging, bounded file/coverage reads and unavailable shared workflow as visible notes', () => {
    expect(homeSource).toContain('t.filesPreviewBound(inbox.files.length, inbox.fileCount)}</p>');
    expect(homeSource).toContain('workspace-editorial-meta workspace-home-bound-note');
    expect(homeSource).toContain('t.pageSummary(inbox.items.length, inbox.unreadTotal)');
    expect(homeSource).toContain('t.pageSummaryLater(inbox.items.length, inbox.unreadTotal)');
    expect(homeSource).toContain('t.filesNotOnPage(unreadFilesNotOnPage)');
    expect(homeSource).not.toContain('t.previewBound');
    expect(homeSource).toContain('t.coveragePreviewBound(inbox.files.length, inbox.fileCount, inbox.coverageTruncated)');
    expect(homeSource).toContain("{inbox.workflowAvailable ? t.assignmentsShared : t.assignmentsBound}</p>");
    expect(homeSource).toContain('t.coverageBoundary');
    expect(rule(homeCss, '.workspace-home-bound-note')).toContain('border-inline-start-color: var(--ui-warning-text)');
    const summary = /\.workspace-home-inbox \.workspace-home-summary,\s*\.workspace-home-watch \.workspace-home-summary\s*\{([^}]*)\}/u.exec(homeCss)?.[1] ?? '';
    expect(summary).toContain('font-weight: 600');
  });

  it('keeps labelled metadata readable in two columns on wider cards and one column at 320px', () => {
    const meta = rule(homeCss, '.workspace-inbox-meta');
    expect(meta).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(meta).toContain('font-size: 12px');
    expect(homeCss).toContain('@container workspace-home-watch (inline-size >= 34rem)');
    expect(homeCss).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(rule(homeCss, '.workspace-inbox-meta dt')).toContain('font-weight: 600');
    expect(rule(homeCss, '.workspace-inbox-meta dd')).toContain('overflow-wrap: anywhere');
    expect(homeCss).toContain('.workspace-home-inbox .workspace-editorial-list .workspace-editorial-list .workspace-editorial-title');
    expect(homeCss).toContain('@media (width <= 22rem)');
  });

  it('keeps EN and FR inbox labels in parity without delivery, all-clear or verified claims', () => {
    const en = homeSource.match(/  en: \{([\s\S]*?)\n  \},\n  fr: \{/u)?.[1] ?? '';
    const fr = homeSource.match(/  fr: \{([\s\S]*?)\n  \},\n\};/u)?.[1] ?? '';
    for (const key of ['sourceLabel', 'languageLabel', 'firstObserved', 'unknownSource', 'unreadListLabel', 'languages', 'coverageDetails']) {
      expect(en, key).toContain(key + ':');
      expect(fr, key).toContain(key + ':');
    }
    expect(en).toContain("firstObserved: 'First observed'");
    expect(fr).toContain("firstObserved: 'Première observation'");
    expect(en).toContain("unreadListLabel: 'Unread changes by policy file'");
    expect(fr).toContain("unreadListLabel: 'Changements non lus par dossier'");
    expect(en).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
    expect(fr).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
  });
});

describe('Digest preview clarity and dead-end cleanup', () => {
  it.each([
    ['en', 'Unread for you', 'Open policy files', 'Nothing in stored observations qualifies for this preview yet.'],
    ['fr', 'Non lu pour vous', 'Ouvrir les dossiers', 'Aucun élément des observations enregistrées ne répond encore'],
  ] as const)('marks each preview item as personal unread and gives the empty preview a next step (%s)', (
    language, unread, openFiles, emptyDetail,
  ) => {
    const preview = { ...ready, groups: [{ fileId, fileTitle: 'Fiscal measures', items: [item] }] } satisfies DigestPreviewData;
    const html = render(createElement(WorkspaceDigestPreview, { workspaceId, language, preview, coverage }));
    expect(html).toContain('class="workspace-digest-item-state"');
    expect(html).toContain(unread);
    expect(html).toContain('class="workspace-editorial-meta workspace-digest-meta-row"');
    const labelled = /<ul class="workspace-editorial-list" role="list" aria-labelledby="([^"]+)">/u.exec(html)?.[1];
    expect(labelled).toBeTruthy();
    expect(html).toContain('id="' + labelled + '"');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('role="status"');

    const empty = render(createElement(WorkspaceDigestPreview, {
      workspaceId, language, preview: ready, coverage,
    }));
    expect(empty).toContain(emptyDetail);
    expect(empty).toContain('href="/workspaces/team/files' + (language === 'fr' ? '?lang=fr' : '') + '"');
    expect(empty).toContain(openFiles);
    expect(empty).not.toContain('<form');
    expect(empty).not.toContain('<button');
  });

  it('keeps preview-only, no-delivery and personal-unread boundaries and shares source helpers with the inbox', () => {
    expect(copyShape(workspaceDigestCopy.fr)).toEqual(copyShape(workspaceDigestCopy.en));
    expect(workspaceDigestCopy.en.previewBoundary).toContain('Preview only');
    expect(workspaceDigestCopy.en.previewBoundary).toContain('no email, notification or scheduled digest is sent');
    expect(workspaceDigestCopy.en.previewBoundary).toContain('Unread changes are personal');
    expect(workspaceDigestCopy.fr.previewBoundary).toContain('Aperçu seulement');
    expect(workspaceDigestCopy.fr.previewBoundary).toContain('ne marque rien comme lu');
    expect(digestSource).not.toContain('workspaceFeedCopy');
    expect(digestSource).not.toMatch(/subscribe|opt[- ]in|deliveryEnabled|providerEnabled|type="checkbox"/iu);
    expect(digestSource).toContain('workspaceSourceLabel(item.source, language, t.unknownSource)');
    expect(digestSource).toContain('workspaceSourceDateLabel(date, language)');
    expect(copySource).toContain('export function workspaceSourceLabel(');
    expect(copySource).toContain('export function workspaceSourceDateLabel(');
    expect(workspaceSourceLabel('gazette', 'en', 'Other source')).toBe('Gazette');
    expect(workspaceSourceLabel('unknown-family', 'fr', 'Autre source')).toBe('Autre source');
    expect(workspaceSourceDateLabel({ value: '2026', precision: 'year' }, 'en')).toBe('2026');
    expect(workspaceSourceDateLabel({ value: '2026-12', precision: 'month' }, 'fr')).toContain('2026');
    expect(workspaceSourceDateLabel({ value: '2026-12-10', precision: 'day' }, 'en')).toContain('Dec');
    expect(workspaceSourceDateLabel({ value: '2026-12-10', precision: 'day' }, 'fr')).toContain('déc');
  });

  it('styles digest boundaries, metadata rows and coverage notes for narrow screens', () => {
    const boundary = rule(homeCss, '.workspace-digest-boundary');
    expect(boundary).toContain('border-inline-start: 3px solid var(--primary)');
    expect(boundary).toContain('overflow-wrap: anywhere');
    const row = rule(homeCss, '.workspace-digest-meta-row');
    expect(row).toContain('display: flex');
    expect(row).toContain('flex-wrap: wrap');
    expect(homeCss).toContain('.workspace-digest-meta-row { flex-direction: column; gap: .1rem; }');
    expect(rule(homeCss, '.workspace-digest-coverage-note')).toContain('overflow-wrap: anywhere');
    expect(homeCss).not.toMatch(/font-size:\s*\.(8125|825|84|85)rem/u);
  });
});

describe('Onboarding notices and error states stay actionable and honest', () => {
  it('ties the writers action to the notice body and keeps a single setup link in both languages', () => {
    for (const language of ['en', 'fr'] as const) {
      const html = render(createElement(WorkspaceOnboardingNotice, {
        kind: 'first-run', language, workspaceId, canWrite: true,
      }));
      expect(html).toContain('data-kind="first-run"');
      const bodyId = /<p id="([^"]+-body)">/u.exec(html)?.[1];
      expect(bodyId).toBeTruthy();
      expect(html).toContain('aria-describedby="' + bodyId + '"');
      expect(html).toContain('class="workspace-onboarding-boundaries"');
      expect(html.match(/href=/gu)).toHaveLength(1);
      expect(html).toContain(workspaceMonitoringCopy[language].firstRunTitle);
    }
    const viewer = render(createElement(WorkspaceOnboardingNotice, {
      kind: 'no-events', language: 'fr', workspaceId, canWrite: false, firstFileId: fileId,
    }));
    expect(viewer).toContain(workspaceMonitoringCopy.fr.viewerReadOnly);
    expect(viewer).not.toContain('href=');
    expect(onboardingSource).toContain('data-kind={kind}');
    expect(onboardingSource).toContain('aria-describedby={bodyId}');
    expect(homeCss).toContain('.workspace-onboarding-boundaries');
    expect(homeCss).toContain(".workspace-onboarding[data-kind='first-run']");
  });

  it('keeps retry/error patterns consistent and free of idle live regions', () => {
    expect(homeSource).toContain('role="alert"');
    expect(homeSource).toContain('href={location.pathname + location.search}');
    expect(digestSource).toContain('workspace-home-panel-error workspace-digest-unavailable');
    expect(digestSource).toContain('role="alert"');
    expect(digestSource).toContain('href={retryHref}');
    expect(homeCss).toContain(".workspace-home-inbox a:focus-visible");
    expect(homeCss).toContain('min-block-size: 2.75rem');
    expect(homeCss).toContain('min-inline-size: 2.75rem');
    expect(homeSource).not.toMatch(/role="status"[^>]*>\s*<\/p>/u);
    expect(digestSource).not.toContain('role="status"');
  });
});
