import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const appDir = (name: string) => readFileSync(new URL(`../services/home/app/${name}`, import.meta.url), 'utf8');

const cssFiles = [
  'app.css',
  'parlvu.css',
  'policy-setup.css',
  'workspace-calendar.css',
  'workspace-home.css',
  'workspace-live.css',
  'workspace-source-records.css',
  'workspace-surfaces.css',
] as const;

const ONE_OFFS = /\\.(8125|825|84|85)rem/;

function ruleBody(source: string, selector: string): string | null {
  const wanted = selector.replace(/\s+/g, ' ').trim();
  let cursor = 0;
  while (cursor < source.length) {
    const open = source.indexOf('{', cursor);
    if (open < 0) return null;
    const boundary = Math.max(source.lastIndexOf('}', open), source.lastIndexOf('{', open - 1), source.lastIndexOf(';', open));
    const selectors = source.slice(boundary + 1, open).split(',').map((part) => part.replace(/\s+/g, ' ').trim());
    if (!selectors.includes(wanted)) {
      cursor = open + 1;
      continue;
    }
    let depth = 0;
    for (let end = open; end < source.length; end += 1) {
      if (source[end] === '{') depth += 1;
      else if (source[end] === '}') depth -= 1;
      if (depth === 0) return source.slice(open + 1, end);
    }
    return null;
  }
  return null;
}

// Role mapping from docs/product/procurement/UI-SPEC.md 1.2: Meta 12px, Body and Data 13px.
const mappings: ReadonlyArray<readonly [file: string, selector: string, size: 12 | 13]> = [
  ['app.css', '.workspace-field-error', 13],
  ['app.css', '.workspace-notice', 13],
  ['app.css', '.workspace-watch-summary', 12],
  ["app.css", ".policy-file-feed [data-slot='section-header'] h3", 13],
  ["app.css", ".freshness-metric [data-slot='status-badge']", 12],
  ['app.css', '.workspace-invite-link input', 13],
  ['parlvu.css', '.parlvu-transcript-caveat', 12],
  ['parlvu.css', '.parlvu-transcript-note', 13],
  ['parlvu.css', '.parlvu-language-option', 12],
  ['parlvu.css', '.parlvu-follow-state', 12],
  ['parlvu.css', '.parlvu-follow-button', 13],
  ['parlvu.css', '.parlvu-coverage', 13],
  ['policy-setup.css', '.policy-setup-autosave-note', 13],
  ['policy-setup.css', '.policy-setup-field p', 13],
  ['policy-setup.css', '.policy-setup-summary dt', 12],
  ['workspace-calendar.css', '.workspace-calendar-range', 12],
  ['workspace-calendar.css', '.workspace-calendar-coverage li', 13],
  ['workspace-calendar.css', '.workspace-calendar-live-header p', 13],
  ['workspace-calendar.css', '.workspace-calendar-live-state', 13],
  ['workspace-calendar.css', '.workspace-calendar-live-item > a', 13],
  ['workspace-home.css', '.workspace-home-inbox-loading', 12],
  ['workspace-home.css', '.workspace-home-panel-error > p', 13],
  ['workspace-home.css', '.workspace-home-brief-drafts', 12],
  ['workspace-live.css', '.workspace-sitting-partial', 13],
  ['workspace-source-records.css', '.workspace-record-companion', 12],
  ['workspace-source-records.css', '.workspace-record-field label', 12],
  ['workspace-source-records.css', '.workspace-record-submit p', 13],
  ['workspace-surfaces.css', '.workspace-editorial-meta', 12],
];

describe('meta/body type scale', () => {
  it.each(cssFiles)('removes the .8125/.825/.84/.85rem one-offs from %s', (file) => {
    const css = appDir(file);
    expect(css).not.toMatch(new RegExp(`font-size:\\s*${ONE_OFFS.source}`));
    expect(css).not.toMatch(new RegExp(`font:\\s*${ONE_OFFS.source}`));
  });

  it('keeps the body shorthand at the 13px body step', () => {
    expect(appDir('app.css')).toContain('font: 13px/1.55 var(--style-font-sans)');
  });

  it.each(mappings)('%s %s declares the canonical %ipx', (file, selector, size) => {
    const body = ruleBody(appDir(file), selector);
    expect(body, `missing rule ${selector}`).not.toBeNull();
    expect(body).toContain(`font-size: ${size}px`);
  });
});
