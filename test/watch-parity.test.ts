import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PolicyWatchStateKind } from '../src/web/policy-watch-state';
import { watchStateLabels, watchStateReasons } from '../services/home/app/watch-state-copy';

// Import the TSX component through vi.importActual: this test lives in the
// shared .ts program, which has no JSX setting (the pattern
// test/workspace-empty-state.test.ts uses).
const { WatchStateBadge } = await vi.importActual('../services/home/app/watch-presentation') as {
  WatchStateBadge: (props: { state: PolicyWatchStateKind; language: 'en' | 'fr' }) => React.ReactNode;
};
const { watchStateTone } = await vi.importActual('../services/home/app/workspace-state') as {
  watchStateTone: Record<PolicyWatchStateKind, string>;
};

const states: PolicyWatchStateKind[] = ['watching', 'saved-not-watching', 'not-watching-exclusions', 'watching-with-exclusions'];
const languages = ['en', 'fr'] as const;
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Every surface that renders a watch state badge in this PR. PR 2 adds the
// procurement and policy-watch surfaces to this list.
const surfaces = [
  ['workspace watchlist', 'services/home/app/routes/workspace-watchlist.tsx'],
  ['policy gazette tab', 'services/home/app/policy-gazette-view.tsx'],
] as const;

describe('watch state parity', () => {
  it('covers all four states in both languages', () => {
    expect(states).toHaveLength(4);
    expect(languages).toHaveLength(2);
    for (const state of states) for (const language of languages) {
      expect(watchStateLabels[language][state]).toBeTruthy();
    }
  });

  for (const language of languages) {
    for (const state of states) {
      it(`${state} in ${language}: one label and one tone`, () => {
        const html = renderToStaticMarkup(createElement(WatchStateBadge, { state, language }));
        expect(html).toContain(watchStateLabels[language][state]);
        expect(html).toContain('data-slot="status-badge"');
        expect(html).toContain(`data-tone="${watchStateTone[state]}"`);
        expect(watchStateReasons[language][state]).toBeTruthy();
      });
    }
  }

  it('keeps the English and French reason tables in step', () => {
    expect(Object.keys(watchStateReasons.fr).sort()).toEqual(Object.keys(watchStateReasons.en).sort());
  });

  for (const [name, path] of surfaces) {
    it(`${name}: adopts the shared badge and keeps no private state table`, () => {
      const file = source(path);
      expect(file).toContain('WatchStateBadge');
      expect(file).not.toMatch(/states:\s*\{/);
      for (const state of states) {
        // No surface re-declares a kind-keyed table of its own.
        expect(file).not.toMatch(new RegExp(`['"]${state}['"]\\s*:\\s*['"{]`));
        expect(file).not.toContain(watchStateReasons.en[state]);
      }
    });
  }
});
