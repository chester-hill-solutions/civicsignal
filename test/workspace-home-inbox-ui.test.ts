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
  it('puts unread items first and keeps complete unread totals visible beside paged rows', () => {
    expect(homeSource.indexOf('<UnreadInbox')).toBeLessThan(homeSource.indexOf('<CoverageGaps'));
    expect(homeSource.indexOf('<CoverageGaps')).toBeLessThan(homeSource.indexOf('<nav className="workspace-home-secondary"'));
    expect(homeSource).toContain('t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)');
    expect(homeSource).toContain('t.pageSummary(inbox.items.length, inbox.unreadTotal)');
    expect(homeSource).toContain('t.pageSummaryLater(inbox.items.length, inbox.unreadTotal)');
    expect(homeSource).toContain('inbox.filesTruncated &&');
    expect(homeSource).toContain('[...groups.entries()].map');
    expect(homeSource).toContain('t.filesNotOnPage(unreadFilesNotOnPage)');
    expect(homeSource).toContain('t.fileCountUnavailable');
    expect(homeSource).not.toContain('t.fileOutsidePreview');
    expect(homeSource).not.toContain('t.previewBound');
  });

  it('keeps EN and FR inbox, coverage, empty, and paging copy in parity', () => {
    expect(workspaceDestinationLabels.en.overview).toBe('Inbox');
    expect(workspaceDestinationLabels.fr.overview).toBe('Boîte de réception');
    expect(homeSource).toContain("title: 'Inbox'");
    expect(homeSource).toContain("title: 'Boîte de réception'");
    expect(homeSource).toContain('unreadEmpty:');
    expect(homeSource).toContain('<WorkspaceEmpty title={t.unreadEmpty} />');
    expect(homeSource).toContain('inbox.items.length > 0');
    expect(homeSource).toContain('coverageNone:');
    expect(homeSource).toContain('coveragePreviewIncomplete:');
    expect(homeSource).toContain('inbox.filesTruncated || inbox.coverageTruncated ? t.coveragePreviewIncomplete : t.coverageNone');
    expect(homeSource).toContain('filesPreviewBound:');
    expect(homeSource).toContain('coveragePreviewBound:');
    expect(homeSource).toContain('inbox.coverageTruncated');
    for (const key of ['pageSummary', 'pageSummaryLater', 'paginationLabel', 'nextPage', 'newestUnread',
      'cursorEmpty', 'invalidCursor', 'pageLoaded', 'filesNotOnPage']) {
      expect(homeSource.match(new RegExp('\\b' + key + ':', 'g'))?.length, key).toBeGreaterThanOrEqual(2);
    }
    expect(homeSource).toContain('useAppLanguage()');
    expect(homeSource).toContain('copy[language]');
    const en = homeSource.match(/  en: \{([\s\S]*?)\n  \},\n  fr: \{/u)?.[1];
    const fr = homeSource.match(/  fr: \{([\s\S]*?)\n  \},\n\};/u)?.[1];
    expect(en).toBeDefined();
    expect(fr).toBeDefined();
    expect(copyKeys(en ?? '')).toEqual(copyKeys(fr ?? ''));
    expect(copyKeys(en ?? '').length).toBeGreaterThan(0);
  });

  it('keeps route-level unavailable and retry copy in EN and FR parity without new delivery claims', () => {
    for (const key of ['pageUnavailableTitle', 'pageUnavailable', 'deniedTitle', 'denied', 'backToWorkspaces', 'retry']) {
      expect(homeSource.match(new RegExp(`\\b${key}:`, 'g'))?.length, key).toBeGreaterThanOrEqual(2);
    }
    const copyStart = homeSource.indexOf('const copy = {');
    const copyEnd = homeSource.indexOf('\ntype Language');
    const copySource = homeSource.slice(copyStart, copyEnd);
    expect(copySource).not.toMatch(/subscribe|opt[- ]in|newsletter|will send|sera envoyé/iu);
    expect(homeSource).toContain('export function ErrorBoundary({ error }: { error: unknown })');
    expect(homeSource).toContain('href={location.pathname + location.search}');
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
    expect(coverageSource).toContain('{canWrite');
    expect(coverageSource).toContain('<Link to={criteriaEditHref}>{t.addTerms}</Link>');
    expect(coverageSource).toContain('{monitoring.readOnlyTerms}');
    expect(coverageSource).toContain('<details className="workspace-coverage-details">');
    expect(coverageSource).toContain('<summary>{t.coverageDetails}</summary>');
    expect(homeSource).toContain('link={{ label: t.coverageLink, target: localeHref(workspaceFilesHref(workspaceId), language) }}');
  });

  it('shows truthful first-run guidance with one writer setup action and read-only viewer copy', () => {
    expect(homeSource).toContain('workspaceOnboardingState({');
    expect(homeSource).toContain("onboarding !== 'ready' && <WorkspaceOnboardingNotice kind={onboarding}");
    expect(homeSource).toContain('canWrite={overview.workspace.canWritePolicy}');
    expect(homeSource).toContain('firstFileId={overview.inbox.files[0]?.id}');
    expect(homeSource).toContain('inbox.fileCount === 0 ? t.coverageNoFiles');
    expect(homeSource).toContain("unreadEmpty: 'No unread changes in stored observations. This does not mean nothing changed at a source; coverage may be incomplete. Review coverage gaps below.'");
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

  it('maps every home coverage state to a shared StatusBadge tone with safe wrapping', () => {
    expect(homeSource).toContain("const coverageTone = { success: 'ok', gap: 'danger', 'not-checked': 'warn', 'not-monitored': 'muted', unknown: 'warn' } as const;");
    expect(homeSource).toContain('<StatusBadge tone={coverageTone[coverage.state]}>{t.coverageStates[coverage.state]}</StatusBadge>');
    expect(homeSource).not.toContain('className="watch-state"');
    expect(homeCss).not.toContain('.workspace-home-watch .watch-state');
    expect(homeCss).toContain('overflow-wrap: anywhere');
  });

  it('keeps inbox and coverage primary and reduces secondary surfaces to quiet workspace links', () => {
    const page = homeSource.slice(homeSource.indexOf('export default function WorkspaceHome'), homeSource.indexOf('export function ErrorBoundary'));
    expect(page.indexOf('<InboxStrip')).toBeLessThan(page.indexOf('<UnreadInbox'));
    expect(page.indexOf('<UnreadInbox')).toBeLessThan(page.indexOf('<CoverageGaps'));
    expect(page.indexOf('<CoverageGaps')).toBeLessThan(page.indexOf('<nav className="workspace-home-secondary"'));
    expect(homeSource).toContain('<nav className="workspace-home-secondary" aria-labelledby="home-secondary-title">');
    expect(homeSource).toContain('<h2 id="home-secondary-title">{t.secondaryTitle}</h2>');
    expect(homeSource).toContain('secondaryTitle:');
    expect(homeSource).not.toContain('secondaryDescription');
    expect(homeSource).toContain('const destinations = workspaceDestinationLabels[language];');
    expect(homeSource).toContain('<li><Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{destinations.files}</Link></li>');
    expect(homeSource).toContain('<li><Link to={localeHref(workspaceBriefingsHref(workspaceId), language)}>{destinations.briefings}</Link></li>');
    expect(homeSource).toContain('<li><Link to={localeHref(workspaceWatchlistHref(workspaceId), language)}>{destinations.watchlist}</Link></li>');
    expect(homeCss).toContain('.workspace-home-secondary');
    expect(homeCss).toContain('.workspace-home-secondary a:focus-visible');
    // Deferred recent files, briefings and watch panels stay off the primary canvas.
    expect(page).not.toContain('<RecentFiles');
    expect(page).not.toContain('<RecentBriefings');
    expect(page).not.toContain('<RecentWatch');
    expect(page).not.toContain('workspace-home-layout');
    expect(homeSource).toContain("<Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.showAll}</Link>");
    expect(homeSource).toContain('t.unreadSummary(inbox.unreadTotal, inbox.unreadFileCount)');
    expect(homeSource).toContain('t.coverageSummary(gapCount, notCheckedCount, notMonitoredCount, unknownCount)');
    expect(homeSource).toContain('t.needAction(urgent)');
    expect(homeSource).toContain('t.watchSummary(watchCount, flagCount, gazetteAvailable)');
    expect(homeSource).toContain('inbox.filesTruncated');
    expect(homeSource).toContain('inbox.coverageTruncated');
    expect(homeSource).toContain('t.pageSummary');
    expect(homeSource).toContain('t.pageSummaryLater');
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

describe('S8 workspace inbox shared workflow UI contract', () => {
  const workflowSource = readFileSync(new URL('../services/home/app/policy-file-workflow.tsx', import.meta.url), 'utf8');
  const actionsSource = readFileSync(new URL('../services/home/app/policy-file-workflow-actions.server.ts', import.meta.url), 'utf8');

  it('loads assignable members only for writers and streams inbox items with their workflow state', () => {
    expect(homeSource).toContain('const resolved = resolvedWorkspace(gate);');
    expect(homeSource).toContain('overview.workspace.canWritePolicy');
    expect(homeSource).toContain('listAssignableMembers(database, actor, resolved).catch(() => [])');
    expect(homeSource).toContain(': [];');
    expect(homeSource).toContain('inbox, assignableMembers,');
    expect(homeSource).toContain("import { listAssignableMembers } from '../../../../src/web/policy-file-workflow.server';");
  });

  it('delegates workflow intents to the shared helper before review and never moves the visit baseline for them', () => {
    const actionSource = homeSource.slice(homeSource.indexOf('export async function action'), homeSource.indexOf('export function headers'));
    expect(actionSource).toContain('isPolicyWorkflowIntent(intent)');
    expect(actionSource).toContain('runPolicyFileWorkflowIntent({');
    expect(actionSource).toContain('actor: { workspaceId: gate.workspaceId, userId: gate.userId }');
    expect(actionSource).toContain('resolved: resolvedWorkspace(gate)');
    expect(actionSource.indexOf('isPolicyWorkflowIntent(intent)')).toBeLessThan(actionSource.indexOf('markVisited('));
    expect(actionSource.indexOf('return runPolicyFileWorkflowIntent')).toBeLessThan(actionSource.indexOf("if (intent !== 'review')"));
    expect(actionSource.match(/markVisited\(/g)).toHaveLength(1);
    expect(actionSource).toContain('redirect(url.pathname + url.search, { headers })');
    expect(actionsSource).toContain('assignPolicyEvent(database, actor');
    expect(actionsSource).toContain('resolvePolicyEvent(database, actor');
    expect(actionsSource).toContain('reopenPolicyEvent(database, actor');
    expect(actionsSource).toContain("if (error.code === 'not-found') throw new Response(null, { status: 404, headers });");
    expect(actionsSource).toContain("{ state: 'forbidden' }, { status: 403, headers }");
    expect(actionsSource).toContain("{ state: 'unavailable' }, { status: 503, headers }");
  });

  it('renders the shared reader/editor workflow in every item and keeps unread copy separate', () => {
    expect(homeSource).toContain("import { PolicyFileWorkflow } from '../policy-file-workflow';");
    expect(homeSource).toContain('<PolicyFileWorkflow language={language} available={workflowAvailable} state={item.workflow ?? null}');
    expect(homeSource).toContain('canWrite={canWrite} assignableMembers={assignableMembers} destination={destination}');
    expect(homeSource).toContain('canWrite={overview.workspace.canWritePolicy} assignableMembers={overview.assignableMembers}');
    expect(homeSource.indexOf('{t.unreadForYou}')).toBeLessThan(homeSource.indexOf('<PolicyFileWorkflow'));
    expect(homeSource).toContain('{inbox.workflowAvailable ? t.assignmentsShared : t.assignmentsBound}');
    expect(homeSource).toContain("assignmentsShared: 'Shared assignment, backup, due date and resolution are available on each item below.");
    expect(homeSource).toContain('separate from your personal unread state');
    expect(homeSource).toContain("assignmentsBound: 'Shared assignment, backup, due date and resolution are temporarily unavailable.");
    expect(homeSource).toContain('L’attribution partagée');
    expect(homeSource).toContain('distinctes de votre état non lu personnel');
    expect(homeSource).not.toContain('no owner or backup is shown.');
    expect(workflowSource).toContain('Shared assignment is temporarily unavailable.');
    expect(workflowSource).toContain('Separate from your personal unread state.');
    expect(workflowSource).toContain('Distinct de votre état non lu personnel.');
  });
});
