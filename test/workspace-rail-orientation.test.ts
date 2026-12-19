/**
 * Workspace orientation: rail disclosure and policy-file tab current state.
 *
 * The rail check is a source contract because the repository has no DOM test
 * infrastructure (see brief-a11y.test.ts) and the disclosure depends on
 * matchMedia, which only exists in a browser. It pins the shape that fixes the
 * 320px order: one <nav>, inside a closed <details>, after the summary.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { policyFileTabActive, policyFileTabs } from '../services/home/app/workspace-copy';

const source = (path: string) => readFileSync(new URL(`../services/home/app/${path}`, import.meta.url), 'utf8');

describe('workspace rail at narrow widths', () => {
  // Comments mention the tags they describe; the contract is about markup.
  const scope = source('routes/workspace-scope.tsx')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  it('uses the rail CSS breakpoint through the SSR-safe matchMedia pattern', () => {
    // workspace-surfaces.css switches to the side rail at 48rem.
    expect(source('workspace-surfaces.css')).toContain('@media (width >= 48rem)');
    expect(scope).toContain("const narrowRailQuery = '(width < 48rem)';");
    expect(scope).toContain('useSyncExternalStore(subscribeNarrowRail,');
    expect(scope).toContain('() => window.matchMedia(narrowRailQuery).matches, () => false');
  });

  it('renders one nav, disclosed from a closed details whose summary precedes it', () => {
    const jsx = scope.slice(scope.indexOf('return <div className="workspace-shell">'));
    expect(scope.match(/<nav\b/g)).toHaveLength(1);
    const details = jsx.indexOf('<details');
    const summary = jsx.indexOf('<summary');
    const nav = jsx.indexOf('{navigation}');
    expect(details).toBeGreaterThan(-1);
    expect(summary).toBeGreaterThan(details);
    expect(nav).toBeGreaterThan(summary);
    // Native <details> with no open attribute is closed by default.
    expect(jsx.slice(details, summary)).not.toContain('open');
    expect(jsx).toContain('{narrow\n        ? <details');
    expect(jsx).toContain(': navigation}');
  });

  it('keeps the bilingual summary label from existing copy', () => {
    expect(scope).toContain("en: { navigation: 'Workspace navigation'");
    expect(scope).toContain("fr: { navigation: 'Navigation de l’espace de travail'");
    expect(scope).toContain("more: 'More'");
    expect(scope).toContain("more: 'Plus'");
    expect(scope).toContain('{t.navigation}');
  });

  it('renders primary monitoring links first and groups the rest in one quiet disclosure', () => {
    // One shared renderer keeps every href and the exact NavLink contract; no link is duplicated.
    expect(scope.match(/\{primary\.map\(renderDestination\)\}/g)).toHaveLength(1);
    expect(scope.match(/\{more\.map\(renderDestination\)\}/g)).toHaveLength(1);
    expect(scope).toContain('workspaceDestinationGroup(key) === \'monitoring\'');
    expect(scope).toContain('workspaceDestinationGroup(key) === \'more\'');
    expect(scope).toContain('const currentInMore = currentDestination ? workspaceDestinationGroup(currentDestination.key) === \'more\' : false;');
    expect(scope).toContain('<ul data-rail-group="primary">');
    expect(scope).toContain('className="workspace-rail-more" open={currentInMore || undefined}');
    expect(scope).toContain('<span>{t.more}</span>');
    expect(scope).toContain('{!narrow && currentInMore && currentDestination && <span className="workspace-rail-current">· {t[currentDestination.key]}</span>}');
    // The secondary disclosure opens itself when the current page is inside it, keeping orientation.
    const nav = scope.slice(scope.indexOf('const navigation ='));
    expect(nav.indexOf('data-rail-group="primary"')).toBeLessThan(nav.indexOf('workspace-rail-more'));
    // Styles keep 44px disclosures and the two-column narrow list.
    const css = source('workspace-surfaces.css');
    expect(css).toContain('.workspace-rail-more > summary');
    expect(css).toContain('min-block-size: 2.75rem');
    expect(css).toContain('@media (width <= 27rem)');
  });
});

describe('policy-file tab current state on brief paths', () => {
  const tabs = policyFileTabs('ws-1', 'file-1', 'en', { canWritePolicy: true });
  const base = '/workspaces/ws-1/files/file-1';

  it('marks exactly one tab, Briefs, on every brief path', () => {
    for (const pathname of [`${base}/brief`, `${base}/briefs`, `${base}/briefs/brief-9`, `${base}/briefs/brief-9/edit`]) {
      expect(tabs.filter(tab => policyFileTabActive(pathname, tab)).map(tab => tab.key)).toEqual(['briefs']);
    }
  });

  it('keeps the file index and other tabs unchanged', () => {
    expect(tabs.filter(tab => policyFileTabActive(base, tab)).map(tab => tab.key)).toEqual(['file']);
    expect(tabs.filter(tab => policyFileTabActive(`${base}/watch`, tab)).map(tab => tab.key)).toEqual(['watch']);
    expect(policyFileTabActive(`${base}/briefing`, tabs[1])).toBe(false);
  });
});
