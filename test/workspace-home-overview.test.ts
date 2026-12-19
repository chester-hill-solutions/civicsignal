import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from + start.length, to);
}

type WatchSignals = {
  recentChecks: unknown[];
  hasWatchedItems: boolean;
  hasUnavailableChecks: boolean;
  gazetteAvailable: boolean;
};

// The repo has no .test.tsx harness (vitest only includes test/**/*.test.ts and the
// home routes import the app shell), so pure route helpers are extracted from the
// source and evaluated as plain TS. They stay dependency-free on purpose.
function sourceFunction(name: string) {
  const start = source.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf('\n}', start);
  expect(end).toBeGreaterThan(start);
  const { code } = transformSync(source.slice(start, end + 2), { loader: 'ts' });
  return new Function(`${code}\nreturn ${name};`)() as (signals: WatchSignals) => unknown;
}

describe('Workspace overview layout contract', () => {
  const page = () => between('export default function WorkspaceHome', 'export function ErrorBoundary');

  it('orders the page: header, visit bar, unread inbox, coverage gaps, quiet workspace links', () => {
    const layout = page();
    const header = layout.indexOf('<header className="workspace-surface-header">');
    const visit = layout.indexOf('<InboxStrip ');
    const unread = layout.indexOf('<UnreadInbox ');
    const coverage = layout.indexOf('<CoverageGaps ');
    const secondary = layout.indexOf('<nav className="workspace-home-secondary"');
    for (const index of [header, visit, unread, coverage, secondary]) expect(index).toBeGreaterThanOrEqual(0);
    expect(visit).toBeGreaterThan(header);
    expect(unread).toBeGreaterThan(visit);
    expect(coverage).toBeGreaterThan(unread);
    expect(secondary).toBeGreaterThan(coverage);
  });

  it('keeps the one-line purpose and digest preview link in the compact header', () => {
    const header = between('<header className="workspace-surface-header">', '</header>');
    expect(header).toContain('<h1 id="workspace-home-title">{t.title}</h1>');
    expect(header).toContain('<p className="workspace-surface-description">{t.description}</p>');
    expect(header).toContain('<WorkspaceDigestLink workspaceId={workspaceId} language={language} />');
    expect(page().indexOf('<LiveNow ')).toBeLessThan(page().indexOf('<InboxStrip '));
  });

  it('reduces secondary surfaces to quiet links and keeps deferred panels off the primary canvas', () => {
    const layout = page();
    for (const removed of ['<RecentFiles', '<RecentBriefings', '<RecentWatch', 'workspace-home-layout', 'workspace-home-rail']) {
      expect(layout).not.toContain(removed);
    }
    expect(layout).toContain('<nav className="workspace-home-secondary" aria-labelledby="home-secondary-title">');
    expect(layout).toContain('<h2 id="home-secondary-title">{t.secondaryTitle}</h2>');
    expect(layout).toContain('const destinations = workspaceDestinationLabels[language];');
    expect(layout).toContain('<li><Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{destinations.files}</Link></li>');
    expect(layout).toContain('<li><Link to={localeHref(workspaceBriefingsHref(workspaceId), language)}>{destinations.briefings}</Link></li>');
    expect(layout).toContain('<li><Link to={localeHref(workspaceWatchlistHref(workspaceId), language)}>{destinations.watchlist}</Link></li>');
    expect(source).not.toContain('secondaryDescription');
  });

  it('labels the watch section with home-updated instead of home-watch', () => {
    expect(source).toContain('aria-labelledby="home-updated"');
    expect(source).toContain('id="home-updated"');
    expect(source).not.toContain('aria-labelledby="home-watch"');
    expect(source).not.toContain('id="home-watch"');
  });

  it('keeps one page h1, the unread h2, coverage SectionHeader and file-group h3s', () => {
    const layout = page();
    expect(layout.match(/<h1 /g)).toHaveLength(1);
    // The h2-per-section markup contract moved to test/section-header.test.ts with the shared component.
    expect(source).toContain('<SectionHeader');
    expect(source).toContain('<h2 id="home-unread" className="workspace-home-inbox-heading" ref={headingRef} tabIndex={-1}>{t.unread}</h2>');
    expect(source).toContain('<h3 id={headingId} className="workspace-editorial-title">');
    expect(source).toContain('<h3 className="workspace-editorial-title">');
    expect(source).toMatch(/<h4 className="workspace-editorial-title">/u);
  });

  it('keeps every existing section id and link label', () => {
    for (const kept of [
      'home-inbox',
      'home-policy-files',
      'home-briefings',
      "watchLink: 'Open Watchlist'",
      "briefingLink: 'View all briefings'",
      "fileLink: 'View all policy files'",
    ]) {
      expect(source).toContain(kept);
    }
  });

  it('keeps both languages of the inbox and panel copy', () => {
    expect(source).toContain("watch: 'Recently updated'");
    expect(source).toContain("watch: 'Mis à jour récemment'");
    for (const key of [
      'inbox', 'reviewed', 'markedReviewed', 'firstVisit', 'firstVisitDetail', 'newSince', 'newBreakdown',
      'needAction', 'flagged', 'draftBriefs', 'draftAttention', 'loadingActivity', 'activityUnavailable',
      'loadingWatch', 'watchUnavailable', 'loadingBriefs', 'briefsUnavailable', 'loadingFiles', 'filesUnavailable',
    ]) {
      expect(source.match(new RegExp(`\\b${key}:`, 'g'))?.length, key).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps the watch summary line and the existing empty states', () => {
    expect(source).toContain('{t.watchSummary(activity.watchCount, activity.flagCount, gazetteAvailable)}');
    for (const kept of ['noWatched', 'noBriefs', 'noFiles', 'create']) {
      expect(source).toMatch(new RegExp(kept + ':\\s'));
    }
  });

  it('keeps English and French copy for every recent-check state', () => {
    for (const key of ['noWatched', 'noChecks', 'noChecksUnavailable', 'unreadable', 'partial']) {
      expect(source.match(new RegExp(`\\b${key}:`, 'g'))?.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('Workspace overview streaming', () => {
  it('returns the deferred slices from the loader instead of awaiting them', () => {
    const loader = between('export async function loader', '\n}');
    // Workspace access and the visit baseline are awaited inside readWorkspaceOverview.
    expect(loader).toContain('await readWorkspaceOverview(');
    expect(loader).not.toMatch(/await\s+overview\.deferred/u);
    expect(loader).not.toMatch(/Promise\.all\(\[\s*overview\.deferred/u);
    expect(loader).not.toMatch(/await\s+[^;\n]*deferred/u);
    expect(loader).toContain('visitBaseline: overview.visitBaseline');
    expect(loader).toContain('deferred: { ...overview.deferred, live }');
  });

  it('streams each secondary panel with a Suspense fallback and real error UI', () => {
    for (const [name, end] of [
      ['RecentWatch', 'function RecentBriefings('],
      ['RecentBriefings', 'function RecentFiles('],
      ['RecentFiles', 'export default function WorkspaceHome'],
    ]) {
      const panel = between(`function ${name}(`, end);
      expect(panel, name).toContain('<Suspense');
      expect(panel, name).toContain('<Await');
      expect(panel, name).toMatch(/fallback=\{<PanelLoading/);
      expect(panel, name).toContain('errorElement={<PanelError');
    }
  });

  it('gives fallbacks and error elements their own honest UI', () => {
    const loading = between('function PanelLoading(', 'function PanelError(');
    expect(loading).toContain('role="status"');
    expect(loading).toContain('aria-live="polite"');
    expect(loading).toContain('workspace-home-skeleton');
    expect(loading).toContain('aria-hidden="true"');
    const error = between('function PanelError(', 'function InboxStrip(');
    expect(error).toContain('role="alert"');
    expect(error).toContain('{retry}');
    expect(error).toContain('href={location.pathname + location.search}');
  });

  it('adds a route-level error boundary with an honest retry that reloads the same URL', () => {
    const boundary = between('export function ErrorBoundary', '\n}');
    expect(source).toContain("import { Await, data, isRouteErrorResponse, Link, redirect, useLocation, UNSAFE_DataRouterNavigationContext } from 'react-router';");
    expect(boundary).toContain('role="alert"');
    expect(boundary).toContain('href={location.pathname + location.search}');
    expect(boundary).toContain('t.pageUnavailableTitle');
    expect(boundary).toContain('digestCopy.unavailableTitle');
    expect(boundary).toContain('t.deniedTitle');
    expect(boundary).toContain('digest ? digestCopy.pageUnavailable : t.pageUnavailable');
    expect(boundary).toContain('localeHref(\'/workspaces\', language)');
  });
});

describe('Workspace overview inbox', () => {
  const strip = between('function InboxStrip(', 'type RecentWatchOverview');

  it('offers a Reviewed action that posts the review intent in a compact visit bar', () => {
    expect(strip).toContain('<section className="workspace-home-inbox" aria-label={t.inbox}>');
    expect(strip).not.toContain('<h2 id="home-inbox">');
    expect(strip).toContain('<form method="post"');
    expect(strip).toContain('name="intent" value="review"');
    expect(strip).toContain('<button type="submit"');
    expect(strip).toContain('disabled={reviewing}');
  });

  it('mounts the review status only after the redirect, never as an idle-empty live region', () => {
    expect(strip).toContain('{announced && <p className="sr-only" role="status">{t.markedReviewed}</p>}');
    expect(strip).not.toContain("announced ? t.markedReviewed : ''");
    expect(strip).not.toContain('aria-live="polite">{announced ?');
    expect(strip).toContain('useState(false)');
    expect(strip).toContain('wasReviewing.current');
  });

  it('states a first visit honestly instead of showing everything as new', () => {
    expect(strip).toContain('visitBaseline === null');
    expect(strip).toContain('t.firstVisit');
    expect(strip).toContain('t.firstVisitDetail');
    expect(strip).toContain('visitBaseline !== null &&');
  });

  it('breaks the new counts out and links action-needed items to their surfaces', () => {
    expect(strip).toContain('t.newSince(fresh)');
    expect(strip).toContain('t.newBreakdown(activity.newSinceVisit)');
    expect(strip).toContain('t.needAction(urgent)');
    expect(strip).toContain('workspaceWatchlistHref(workspace.id)');
    expect(strip).toContain('workspaceBriefingsHref(workspace.id)');
    expect(strip).toContain('activity.flagCount > 0 &&');
    expect(strip).toContain('activity.draftBriefCount > 0 &&');
  });
});

describe('Workspace overview recent checks', () => {
  it('renders every recent check the server returned, in server order', () => {
    const watch = between('function RecentWatch(', 'function RecentBriefings(');
    expect(watch).toContain('recentChecks.map(entry => <RecentWatchRow key={JSON.stringify([entry.kind, entry.file.id, entry.id])}');
    expect(watch).not.toMatch(/recentChecks\.(sort|reverse|slice)\(/);
  });

  it('renders title, file title, kind, state and checked time for each check', () => {
    const row = between('function RecentWatchRow(', 'function RecentWatch(');
    for (const kept of [
      '<Link to={localeHref(detail, language)} lang={entry.language} aria-describedby={id}>{entry.title}</Link>',
      '<Link to={localeHref(policyFileHref(workspaceId, entry.file.id), language)}>{entry.file.title}</Link>',
      '<span>{t[entry.kind]} · {t[entry.language]}</span>',
      'summarizeWorkspaceWatch(entry.result, t, { state: entry.state, canCheck: gazetteAvailable })',
      // State vocabulary unified 2026-12-10: the state renders as the shared StatusBadge.
      '<StatusBadge tone={watchStateTone[entry.state]}>{stateLabel}</StatusBadge>',
      '<time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>',
    ]) expect(row).toContain(kept);
    expect(row).toContain('policyWatchHref(workspaceId, entry.file.id)');
    expect(row).toContain('policyGazetteHref(workspaceId, entry.file.id)');
  });

  it('shows the partial notice next to the list, never instead of it', () => {
    const watch = between('function RecentWatch(', 'function RecentBriefings(');
    expect(watch).toContain('{recentWatchShowsPartial(signals) && <p className="workspace-editorial-meta">{t.partial}</p>}');
    // State vocabulary unified 2026-12-10: the empty message renders through WorkspaceEmpty.
    expect(watch).toContain(': empty && <WorkspaceEmpty title={t[empty]} />}');
  });

  const emptyState = sourceFunction('recentWatchEmptyState');
  const showsPartial = sourceFunction('recentWatchShowsPartial');
  const base: WatchSignals = { recentChecks: [], hasWatchedItems: true, hasUnavailableChecks: false, gazetteAvailable: true };
  const check = { kind: 'provision', id: 'check-1' };

  it('keeps none watched, unavailable, unreadable and no checks reachable and distinct', () => {
    const reachable = {
      noWatched: emptyState({ ...base, hasWatchedItems: false }),
      noChecksUnavailable: emptyState({ ...base, gazetteAvailable: false }),
      unreadable: emptyState({ ...base, hasUnavailableChecks: true }),
      noChecks: emptyState(base),
    };
    expect(reachable).toEqual({
      noWatched: 'noWatched', noChecksUnavailable: 'noChecksUnavailable', unreadable: 'unreadable', noChecks: 'noChecks',
    });
    expect(new Set(Object.values(reachable)).size).toBe(4);
  });

  it('shows no empty copy while checks are listed and flags partial only with unavailable saved results', () => {
    expect(emptyState({ ...base, recentChecks: [check] })).toBeNull();
    expect(showsPartial({ ...base, recentChecks: [check], hasUnavailableChecks: true })).toBe(true);
    expect(showsPartial({ ...base, recentChecks: [check] })).toBe(false);
    expect(showsPartial({ ...base, hasUnavailableChecks: true })).toBe(false);
  });

  it('prefers the unavailable message when Gazette is off even if saved results are unreadable', () => {
    expect(emptyState({ ...base, gazetteAvailable: false, hasUnavailableChecks: true })).toBe('noChecksUnavailable');
  });
});
