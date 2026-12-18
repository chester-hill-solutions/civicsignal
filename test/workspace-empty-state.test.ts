/**
 * One state vocabulary and one empty pattern.
 *
 * WatchStateBadge carries every watch state, with the tone from the single
 * watchStateTone map and the label from the shared watchStateLabels table.
 * WorkspaceEmpty is the Empty-based empty/unavailable pattern, and each
 * adoption below replaced the surface's own empty container.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ComponentType, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

const source = (path: string) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

// Home installs its own React tree. Render with that copy so the component's
// JSX and this test share one renderer (the pattern section-header.test.ts uses).
const homeRequire = createRequire(new URL('../services/home/package.json', import.meta.url));
const { createElement } = homeRequire('react') as typeof import('react');
const { renderToStaticMarkup } = homeRequire('react-dom/server') as typeof import('react-dom/server');

type WorkspaceEmptyProps = { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string };
const { WorkspaceEmpty } = await vi.importActual(
  '../services/home/components/ui/workspace-empty',
) as { WorkspaceEmpty: ComponentType<WorkspaceEmptyProps> };
const { watchStateTone } = await vi.importActual(
  '../services/home/app/workspace-state',
) as { watchStateTone: Record<string, string> };

function render(props: WorkspaceEmptyProps) {
  return renderToStaticMarkup(createElement(WorkspaceEmpty, props));
}

describe('watch state badges', () => {
  it('maps all four watch states to one tone vocabulary', () => {
    expect(watchStateTone).toEqual({
      watching: 'ok',
      'saved-not-watching': 'muted',
      'not-watching-exclusions': 'warn',
      'watching-with-exclusions': 'danger',
    });
  });

  const BADGES: [string, string, string, string][] = [
    ['workspace home', 'services/home/app/routes/workspace-home.tsx',
      "const stateLabel = entry.state === 'not-watching-exclusions' ? t.excluded : t.states[entry.state];",
      '<StatusBadge tone={watchStateTone[entry.state]}>{stateLabel}</StatusBadge>'],
    ['workspace watchlist', 'services/home/app/routes/workspace-watchlist.tsx',
      '', '<WatchStateBadge state={entry.state} language={language} />'],
    ['policy setup summary', 'services/home/app/policy-setup-summary.tsx',
      '',
      '<StatusBadge tone={watchStateTone[watch.kind]}>{t.watchStates[watch.kind]}</StatusBadge>'],
    ['policy gazette view', 'services/home/app/policy-gazette-view.tsx',
      '', '<WatchStateBadge state={effective} language={language} />'],
  ];

  for (const [name, path, label, badge] of BADGES) {
    it(`${name}: renders the shared watch badge`, () => {
      const file = source(path);
      if (label) expect(file).toContain(label);
      expect(file).toContain(badge);
      expect(file).not.toContain('className="watch-state"');
    });
  }

  it('deletes the .watch-state rule once no span remains', () => {
    expect(source('services/home/app/app.css')).not.toContain('.watch-state');
  });
});

describe('WorkspaceEmpty contract', () => {
  it('renders the shared Empty with the workspace hook class', () => {
    const html = render({ title: 'Nothing here yet.' });
    expect(html).toContain('data-slot="empty"');
    expect(html).toContain('workspace-empty');
    expect(html).toContain('Nothing here yet.');
  });

  it('renders description and action only when the caller supplies them', () => {
    const bare = render({ title: 'A' });
    expect(bare).not.toContain('data-slot="empty-description"');
    expect(bare).not.toContain('data-slot="empty-content"');
    const full = render({ title: 'A', description: 'B', action: createElement('a', { href: '/x' }, 'Open') });
    expect(full).toContain('data-slot="empty-description"');
    expect(full).toContain('data-slot="empty-content"');
    expect(full).toContain('<a href="/x">Open</a>');
  });

  it('keeps the caller className alongside the hook class', () => {
    expect(render({ title: 'A', className: 'policy-file-empty' })).toContain('policy-file-empty');
  });
});

describe('WorkspaceEmpty adoption', () => {
  const ADOPTED: [string, string][] = [
    ['workspace home', 'services/home/app/routes/workspace-home.tsx'],
    ['workspace watchlist', 'services/home/app/routes/workspace-watchlist.tsx'],
    ['workspace sources', 'services/home/app/routes/workspace-sources.tsx'],
    ['workspace briefings', 'services/home/app/routes/workspace-briefings.tsx'],
    ['workspace files', 'services/home/app/routes/workspace-files.tsx'],
    ['workspace procurement', 'services/home/app/workspace-procurement.tsx'],
    ['policy file feed', 'services/home/app/policy-file-feed.tsx'],
    ['procurement entry', 'services/home/app/routes/procurement-entry.tsx'],
  ];

  for (const [name, path] of ADOPTED) {
    it(`${name}: uses WorkspaceEmpty and its own old container`, () => {
      const file = source(path);
      expect(file).toContain('<WorkspaceEmpty');
      expect(file).not.toContain('workspace-surface-empty');
      expect(file).not.toContain('proc-watch-empty');
    });
  }

  it('keeps the sources status region around its empty', () => {
    const sources = source('services/home/app/routes/workspace-sources.tsx');
    expect(sources).toContain('<div role="status"><WorkspaceEmpty title={emptyMessage} /></div>');
  });

  it('removes the orphaned empty CSS', () => {
    expect(source('services/home/app/procurement.css')).not.toContain('.proc-watch-empty');
    expect(source('services/home/app/workspace-surfaces.css')).not.toContain('.workspace-surface-empty');
    expect(source('services/home/app/policy-setup.css')).not.toContain('.policy-file-empty');
  });
});

describe('policy file feed state and empty contracts', () => {
  const feed = () => source('services/home/app/policy-file-feed.tsx');

  it('renders the headline as a button only when the reader is enabled', () => {
    const file = feed();
    expect(file).toMatch(/readerEnabled\s*\n\s*\? <button type="button" className="feed-row-open"/u);
    expect(file).toContain('onClick={event => onOpen(event.currentTarget)}>{headline}</button>');
    expect(file).toContain(': record.meta.officialUrl');
    expect(file).toContain('<a className="feed-row-open" href={record.meta.officialUrl} target="_blank" rel="noopener noreferrer">{headline}</a>');
    expect(file).toContain('<div className="feed-row-open">{headline}</div>');
  });

  it('renders the semantic related row as a link or text without the reader', () => {
    const file = feed();
    expect(file).toContain('? <button type="button" className="feed-row-open" onClick={event => open(record, event.currentTarget)}>');
    expect(file).toContain(': result.citationUrl');
    expect(file).toContain('<a href={result.citationUrl} target="_blank" rel="noopener noreferrer"><strong lang={result.language}>{result.title}</strong></a>');
    expect(file).toContain(': <strong lang={result.language}>{result.title}</strong>}');
  });

  it('adopts SectionHeader for the likely group head with the same title and count', () => {
    const file = feed();
    expect(file).toContain('<SectionHeader id="feed-group-likely" title={t.likely} level="h3"');
    expect(file).toContain('count={<span className="feed-count-badge">{likelyAll.length}</span>}');
    expect(file).not.toContain('feed-group-head');
    expect(source('services/home/app/app.css')).not.toContain('.feed-group-head');
  });

  it('mounts each role=status region only when it announces something', () => {
    const file = feed();
    expect(file).toContain('if (total === 0 && !week) return null;');
    expect(file).toContain('<FeedStatusRegion counts={t.status(likelyAll.length, passing.length, dismissed.length)}');
    expect(file).toContain('total={likelyAll.length + passing.length + dismissed.length} />');
    expect(file).toContain("{save.data?.state === 'saved' && <p role=\"status\">{t.relatedSaved}</p>}");
    expect(file).toContain("{save.data?.state === 'invalid' && <p role=\"alert\">{t.relatedSaveInvalid}</p>}");
    const reader = source('services/home/app/policy-reader-sheet.tsx');
    expect(reader).toContain("const saveSucceeded = save.data?.state === 'saved' || save.data?.state === 'already-saved';");
  });
});
