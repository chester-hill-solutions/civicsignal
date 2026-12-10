import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ComponentType, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

// Home installs its own React tree. Render with that copy so the component's
// JSX and this test share one renderer (the pattern calendar-live.test.ts uses).
const homeRequire = createRequire(new URL('../services/home/package.json', import.meta.url));
const { createElement } = homeRequire('react') as typeof import('react');
const { renderToStaticMarkup } = homeRequire('react-dom/server') as typeof import('react-dom/server');

type SectionHeaderProps = {
  id: string; title: ReactNode; count?: ReactNode; action?: ReactNode; level?: 'h2' | 'h3';
};
// importActual keeps the .tsx out of the tooling TS program (its JSX is
// checked by services/home's own tsconfig), the pattern parlvu-label.test.ts uses.
const { SectionHeader } = await vi.importActual('../services/home/components/ui/section-header') as {
  SectionHeader: ComponentType<SectionHeaderProps>;
};

function render(props: SectionHeaderProps) {
  return renderToStaticMarkup(createElement(SectionHeader, props));
}

function source(path: string) {
  return readFileSync(new URL('../' + path, import.meta.url), 'utf8');
}

describe('SectionHeader contract', () => {
  it('renders an h2 by default and forwards the id to the heading', () => {
    expect(render({ id: 'home-updated', title: 'Recently updated' }))
      .toBe('<header data-slot="section-header"><h2 id="home-updated">Recently updated</h2></header>');
  });

  it('renders an h3 when the caller asks for level h3', () => {
    const html = render({ id: 'row-title', title: 'Row', level: 'h3' });
    expect(html).toContain('<h3 id="row-title">Row</h3>');
    expect(html).not.toContain('<h2');
  });

  it('renders a count only when supplied and never rewrites its text', () => {
    expect(render({ id: 'a', title: 'A' })).not.toContain('section-header-count');
    expect(render({ id: 'a', title: 'A', count: 3 }))
      .toContain('<span data-slot="section-header-count" class="text-muted-foreground">3</span>');
    expect(render({ id: 'a', title: 'A', count: '12 results' })).toContain('>12 results</span>');
    expect(render({ id: 'a', title: 'A', count: '· 3' })).toContain('>· 3</span>');
  });

  it('renders the caller action as a direct child after the heading and count', () => {
    const html = render({
      id: 'a', title: 'A', count: 2, action: createElement('a', { href: '/target' }, 'Open'),
    });
    expect(html).toBe('<header data-slot="section-header"><h2 id="a">A</h2><span data-slot="section-header-count" class="text-muted-foreground">2</span><a href="/target">Open</a></header>');
  });
});

describe('SectionHeader adoption', () => {
  const home = source('services/home/app/routes/workspace-home.tsx');
  const procurement = source('services/home/app/workspace-procurement.tsx');

  it('replaces the workspace home ad-hoc header at every section', () => {
    expect(home).toContain("import { SectionHeader } from '../../components/ui/section-header';");
    expect(home).not.toContain('function SectionHeader(');
    for (const id of ['home-updated', 'home-briefings', 'home-policy-files']) {
      expect(home).toContain(`<SectionHeader id="${id}"`);
    }
    // The links and their targets are the ones the sections already had.
    expect(home).toContain("action={<Link to={localeHref(workspaceWatchlistHref(workspace.id), language)}>{t.watchLink}</Link>}");
    expect(home).toContain('action={<Link to={briefings}>{t.briefingLink}</Link>}');
    expect(home).toContain('action={<Link to={fileList}>{t.fileLink}</Link>}');
  });

  it('replaces the procurement watch group header and keeps its count text', () => {
    expect(procurement).toContain("import { SectionHeader } from '../components/ui/section-header';");
    expect(procurement).toContain('<SectionHeader id={id} title={title} count={<>· {items.length}</>} />');
    expect(procurement).not.toContain('proc-watch-group-head');
  });

  it('keeps the workspace header layout on the shared header', () => {
    const css = source('services/home/app/workspace-home.css');
    const rule = /\.workspace-home-layout \[data-slot='section-header'\] \{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const kept of [
      'display: flex;', 'flex-wrap: wrap;', 'align-items: center;',
      'justify-content: space-between;', 'gap: .15rem .75rem;', 'min-block-size: 2.75rem;',
    ]) expect(rule).toContain(kept);
    const action = /\.workspace-home-layout \[data-slot='section-header'\] > a,([\s\S]*?)\}/.exec(css)?.[0] ?? '';
    expect(action).toContain('min-inline-size: 2.75rem;');
    expect(action).toContain('min-block-size: 2.75rem;');
  });
});
