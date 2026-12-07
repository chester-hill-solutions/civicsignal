import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');

function between(start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from + start.length, to);
}

describe('Workspace overview layout contract', () => {
  it('renders files, then briefings, then updated in ascending source order', () => {
    const files = source.indexOf('<RecentFiles');
    const briefings = source.indexOf('<RecentBriefings');
    const watch = source.indexOf('<RecentWatch');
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
});
