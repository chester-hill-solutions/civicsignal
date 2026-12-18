import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workspaceDestinationLabels } from '../services/home/app/workspace-copy';

const homeSource = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');
const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');
const inboxSource = readFileSync(new URL('../src/web/workspace-inbox.server.ts', import.meta.url), 'utf8');
const workerdTestSource = readFileSync(new URL('./workspace-inbox.workerd.test.ts', import.meta.url), 'utf8');

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function copyKeys(block: string) {
  return (block.match(/^    [\w]+:/gmu) ?? []).map(key => key.trim().slice(0, -1));
}

describe('M17 workspace inbox home UI contract', () => {
  it('puts unread items first and keeps complete unread totals visible beside bounded rows', () => {
    expect(homeSource.indexOf('<UnreadInbox')).toBeLessThan(homeSource.indexOf('<CoverageGaps'));
    expect(homeSource.indexOf('<CoverageGaps')).toBeLessThan(homeSource.indexOf('<div className="workspace-home-layout">'));
    expect(homeSource).toContain('t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)');
    expect(homeSource).toContain('t.previewBound(inbox.items.length, inbox.limit, inbox.unreadTotal)');
    expect(homeSource).toContain('inbox.filesTruncated &&');
    expect(homeSource).toContain('previewOnlyFileIds.map');
    expect(homeSource).toContain('t.fileCountUnavailable');
    expect(homeSource).toContain('t.fileOutsidePreview');
  });

  it('keeps EN and FR inbox, coverage, empty, and bounded-preview copy in parity', () => {
    expect(workspaceDestinationLabels.en.overview).toBe('Inbox');
    expect(workspaceDestinationLabels.fr.overview).toBe('Boîte de réception');
    expect(homeSource).toContain("title: 'Inbox'");
    expect(homeSource).toContain("title: 'Boîte de réception'");
    expect(homeSource).toContain('unreadEmpty:');
    expect(homeSource).toContain('<p className="workspace-surface-empty">{t.unreadEmpty}</p>');
    expect(homeSource).toContain('inbox.items.length > 0');
    expect(homeSource).toContain('coverageNone:');
    expect(homeSource).toContain('coveragePreviewIncomplete:');
    expect(homeSource).toContain('inbox.filesTruncated || inbox.coverageTruncated ? t.coveragePreviewIncomplete : t.coverageNone');
    expect(homeSource).toContain('filesPreviewBound:');
    expect(homeSource).toContain('coveragePreviewBound:');
    expect(homeSource).toContain('inbox.coverageTruncated');
    expect(homeSource).toContain('useAppLanguage()');
    expect(homeSource).toContain('copy[language]');
    const en = homeSource.match(/  en: \{([\s\S]*?)\n  \},\n  fr: \{/u)?.[1];
    const fr = homeSource.match(/  fr: \{([\s\S]*?)\n  \},\n\};/u)?.[1];
    expect(en).toBeDefined();
    expect(fr).toBeDefined();
    expect(copyKeys(en ?? '')).toEqual(copyKeys(fr ?? ''));
    expect(copyKeys(en ?? '').length).toBeGreaterThan(0);
  });

  it('keeps coverage copy truthful: configured vs unconfigured/not-monitored, no verified, late or all-clear claims', () => {
    const copyStart = homeSource.indexOf('const copy = {');
    const copyEnd = homeSource.indexOf('\ntype Language');
    expect(copyStart).toBeGreaterThanOrEqual(0);
    expect(copyEnd).toBeGreaterThan(copyStart);
    const copySource = homeSource.slice(copyStart, copyEnd);
    expect(copySource).not.toMatch(/all[- ]clear/iu);
    expect(copySource).not.toMatch(/\bverified\b/iu);
    expect(copySource).not.toMatch(/\blate\b/iu);
    expect(copySource).not.toContain('vérifié');
    expect(copySource).not.toContain('retard');
    expect(copySource).toContain('configuredLanguages:');
    expect(copySource).toContain('unconfiguredLanguages:');
    expect(copySource).toContain("'not-checked': 'Configured, no successful check yet'");
    expect(copySource).toContain("'not-checked': 'Configuré, aucune vérification réussie à ce jour'");
    expect(copySource).toContain("'not-monitored': 'Not monitored — no source or language configured'");
    expect(copySource).toContain("'not-monitored': 'Non surveillé — aucune source ni langue configurée'");
    expect(homeSource).toContain('t.configuredLanguages(coverage.configuredLanguages)');
    expect(homeSource).toContain('t.unconfiguredLanguages(unconfiguredLanguages)');
    expect(homeSource).toContain('t.missingLanguages(coverage.missingLanguages)');
    expect(homeSource).toContain("coverage.state !== 'unknown'");
    expect(homeSource).toContain("coverage.state === 'not-monitored' ? t.noLanes : t.noLanesYet");
    expect(homeSource).toContain("const unconfiguredLanguages = coverage.state === 'unknown' ? []");
  });

  it('shows known gaps and unknown coverage separately, without treating incomplete reads as all-clear', () => {
    expect(homeSource).toContain("file.coverage.state !== 'success'");
    expect(homeSource).toContain("file.coverage.state === 'unknown'");
    expect(homeSource).toContain('t.coverageSummary(gapCount, notCheckedCount, notMonitoredCount, unknownCount)');
    expect(homeSource).toContain("coverage.state === 'unknown' ? t.lanesUnavailable : coverage.state === 'not-monitored' ? t.noLanes : t.noLanesYet");
    expect(inboxSource).toContain('if (truncated) return \'unknown\' as const;');
    expect(inboxSource).toContain("return 'gap' as const;");
    expect(homeSource).toContain('t.coverageStates[coverage.state]');
  });

  it('links missing-language and coverage-gap CTAs to the existing file criteria editor with locale, never setup', () => {
    const coverageSource = homeSource.slice(homeSource.indexOf('function CoverageRow('),
      homeSource.indexOf('export default function WorkspaceHome'));
    expect(homeSource).toContain('policyCriteriaEditHref(workspaceId, file.id, language)');
    expect(homeSource).toContain('<Link to={criteriaEditHref}>{t.addTerms}</Link>');
    expect(coverageSource).not.toContain('policySetupHref');
    expect(coverageSource).not.toContain('/setup');
    expect(coverageSource).toContain("{canWrite\n        ? <p className=\"workspace-editorial-meta\"><Link to={criteriaEditHref}>{t.addTerms}</Link></p>\n        : <p className=\"workspace-editorial-meta\">{monitoring.readOnlyTerms}</p>}");
    expect(homeSource).toContain('link={{ label: t.coverageLink, target: localeHref(workspaceFilesHref(workspaceId), language) }}');
  });

  it('shows truthful first-run guidance with one writer setup action and read-only viewer copy', () => {
    expect(homeSource).toContain('workspaceOnboardingState({');
    expect(homeSource).toContain("onboarding !== 'ready' && <WorkspaceOnboardingNotice kind={onboarding}");
    expect(homeSource).toContain('canWrite={overview.workspace.canWritePolicy}');
    expect(homeSource).toContain('firstFileId={overview.inbox.files[0]?.id}');
    expect(homeSource).toContain('overview.inbox.fileCount > 0');
    expect(homeSource).toContain('inbox.fileCount === 0 ? t.coverageNoFiles');
    expect(homeSource).toContain("unreadEmpty: 'No unread changes in stored observations. This does not mean nothing changed at a source:");
    expect(homeSource).toContain('coverage may be incomplete');
    expect(homeSource).not.toContain('No unread changes. New source-reported events will appear here.');
    expect(homeSource).not.toContain('No unread changes. New source-reported events will appear here');
  });

  it('does not fabricate sample records or claim an all-clear in home or onboarding copy', () => {
    const copyStart = homeSource.indexOf('const copy = {');
    const copyEnd = homeSource.indexOf('\ntype Language');
    expect(homeSource.slice(copyStart, copyEnd)).not.toMatch(/sample|example|demo|fake|mock|lorem|placeholder/iu);
    expect(homeSource).not.toContain('#create-policy-file');
  });

  it('styles every home coverage watch-state with scoped theme tokens, dot, wrapping and reduced motion', () => {
    for (const state of ['success', 'gap', 'not-checked', 'not-monitored', 'unknown']) {
      expect(homeCss).toContain(`.workspace-home-watch .watch-state[data-state='${state}']`);
      expect(homeCss).toContain(`.workspace-home-watch .watch-state[data-state='${state}']::before`);
    }
    expect(homeCss).toContain('var(--ui-success-text)');
    expect(homeCss).toContain('var(--ui-destructive-text)');
    expect(homeCss).toContain('var(--ui-warning-text)');
    expect(homeCss).toContain('var(--muted-foreground)');
    expect(homeCss).toContain('prefers-reduced-motion');
    expect(homeCss).toContain('flex-wrap: wrap');
    expect(homeCss).toContain('overflow-wrap: anywhere');
    expect(homeSource).toContain('<span className="watch-state" data-state={coverage.state}>{t.coverageStates[coverage.state]}</span>');
  });

  it('keeps inbox and coverage primary and labels retained secondary sections without hiding counts or warnings', () => {
    expect(homeSource).toContain('<section className="workspace-home-secondary" aria-labelledby="home-secondary-title">');
    expect(homeSource).toContain('<h2 id="home-secondary-title">{t.secondaryTitle}</h2>');
    expect(homeSource.indexOf('<CoverageGaps')).toBeLessThan(homeSource.indexOf('<section className="workspace-home-secondary"'));
    expect(homeSource).toContain('secondaryTitle:');
    expect(homeSource).toContain('secondaryDescription:');
    expect(homeCss).toContain('.workspace-home-secondary');
    expect(homeSource).toContain("files: 'Recent policy files'");
    expect(homeSource).toContain("briefings: 'Recent briefings'");
    expect(homeSource).toContain("watch: 'Recently updated'");
    expect(homeSource).toContain('aria-labelledby="home-policy-files"');
    expect(homeSource).toContain('aria-labelledby="home-briefings"');
    expect(homeSource).toContain('aria-labelledby="home-updated"');
    expect(homeSource).toContain("link={{ label: t.showAll, target: localeHref(workspaceFilesHref(workspaceId), language) }}");
    expect(homeSource).toContain('t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)');
    expect(homeSource).toContain('t.coverageSummary(gapCount, notCheckedCount, notMonitoredCount, unknownCount)');
    expect(homeSource).toContain('t.watchSummary(watchCount, flagCount, gazetteAvailable)');
    expect(homeSource).toContain('inbox.filesTruncated');
    expect(homeSource).toContain('inbox.coverageTruncated');
    expect(homeSource).toContain('t.previewBound');
    expect(homeSource).toContain('t.coveragePreviewBound');
  });

  it('keeps only server-authorized files and distinguishes an empty inbox from access/read failure', () => {
    expect(homeSource).toContain('const actor = { userId: user.id, workspaceId: params.workspaceId }');
    expect(homeSource).toContain('readWorkspaceInbox(database, actor)');
    expect(homeSource).toContain('return workspaceReadError(error, headers)');
    expect(inboxSource).toContain('await createWorkspaceAccess(database).requireWorkspace(actor)');
    expect(inboxSource).toContain('const readable = allowedPolicyFileMember(\'workspace.read\')');
    expect(inboxSource).toContain('WHERE file.workspace_id = ?1 AND ${readable}');
    expect(workerdTestSource).toContain("rejects.toMatchObject({ code: 'not-found' })");
    expect(workerdTestSource).toContain('The other tenant\'s unread event is never counted or listed.');
    expect(homeSource).not.toContain('review-file');
    expect(homeSource).not.toContain('mark-history-page-read');
  });
});

describe('M17 workspace inbox navigation copy shape', () => {
  it('keeps matching destination keys between locales', () => {
    expect(copyShape(workspaceDestinationLabels.fr)).toEqual(copyShape(workspaceDestinationLabels.en));
  });
});
