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
  it('renders files, then briefings, then updated in ascending source order', () => {
    const layout = between('export default function WorkspaceHome', '\n}');
    const files = layout.indexOf('<RecentFiles ');
    const briefings = layout.indexOf('<RecentBriefings ');
    const watch = layout.indexOf('<RecentWatch ');
    expect(files).toBeGreaterThanOrEqual(0);
    expect(briefings).toBeGreaterThan(files);
    expect(watch).toBeGreaterThan(briefings);
  });

  it('puts RecentFiles as a direct child of the layout and briefings + watch inside the rail', () => {
    const leftColumn = between('<div className="workspace-home-layout">', '<div className="workspace-home-rail">');
    expect(leftColumn.trim()).toMatch(/^<RecentFiles[^>]*\/>$/);
    const rail = between('<div className="workspace-home-rail">', '</div>');
    expect(rail.trim()).toMatch(/^<RecentBriefings[^>]*\/>\s*<RecentWatch[^>]*\/>$/);
  });

  it('labels the watch section with home-updated instead of home-watch', () => {
    expect(source).toContain('aria-labelledby="home-updated"');
    expect(source).toContain('id="home-updated"');
    expect(source).not.toContain('aria-labelledby="home-watch"');
    expect(source).not.toContain('id="home-watch"');
  });

  it('keeps both languages of the renamed copy', () => {
    expect(source).toContain("watch: 'Recently updated'");
    expect(source).toContain("watch: 'Mis à jour récemment'");
  });

  it('keeps every existing section id and link label', () => {
    for (const kept of [
      'home-policy-files',
      'home-briefings',
      "watchLink: 'Open Watchlist'",
      "briefingLink: 'View all briefings'",
      "fileLink: 'View all policy files'",
    ]) {
      expect(source).toContain(kept);
    }
  });

  it('keeps the watch summary line and the existing empty states', () => {
    expect(source).toContain('{t.watchSummary(watchCount, flagCount, gazetteAvailable)}');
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
      '<span className="watch-state" data-state={entry.state}>{stateLabel}</span>',
      '<time dateTime={entry.result.checkedAt}>{briefCheckTime(entry.result.checkedAt, language)}</time>',
    ]) expect(row).toContain(kept);
    expect(row).toContain('policyWatchHref(workspaceId, entry.file.id)');
    expect(row).toContain('policyGazetteHref(workspaceId, entry.file.id)');
  });

  it('shows the partial notice next to the list, never instead of it', () => {
    const watch = between('function RecentWatch(', 'function RecentBriefings(');
    expect(watch).toContain('{recentWatchShowsPartial(overview) && <p className="workspace-editorial-meta">{t.partial}</p>}');
    expect(watch).toContain(' : empty && <p className="workspace-surface-empty">{t[empty]}</p>}');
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
