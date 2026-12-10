import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PolicyWatchStateKind } from '../src/web/policy-watch-state';
import { watchResultCopy, watchResultMessage, watchStateLabels, watchStateReasons, watchTime, type WatchResultKind } from '../services/home/app/watch-state-copy';

// Import the TSX component through vi.importActual: this test lives in the
// shared .ts program, which has no JSX setting (the pattern
// test/workspace-empty-state.test.ts uses).
const { WatchStateBadge, WatchResultText } = await vi.importActual('../services/home/app/watch-presentation') as {
  WatchStateBadge: (props: { state: PolicyWatchStateKind; language: 'en' | 'fr' }) => React.ReactNode;
  WatchResultText: (props: { state: WatchResultKind; language: 'en' | 'fr'; className?: string }) => React.ReactNode;
};
const { watchStateTone } = await vi.importActual('../services/home/app/workspace-state') as {
  watchStateTone: Record<PolicyWatchStateKind, string>;
};

const states: PolicyWatchStateKind[] = ['watching', 'saved-not-watching', 'not-watching-exclusions', 'watching-with-exclusions'];
const languages = ['en', 'fr'] as const;
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Every surface that renders a watch state badge. The Followed provisions tab
// renders check-result states instead (below), and Procurement has its own
// domain, so neither belongs in this badge list.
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

const resultStates = ['never', 'unavailable', 'quiet', 'predates'] as const;

describe('watch result parity', () => {
  it('covers every result state in both languages with one message', () => {
    expect(resultStates).toHaveLength(4);
    for (const language of languages) {
      for (const state of resultStates) {
        expect(watchResultCopy[language][state]).toBeTruthy();
        expect(watchResultMessage(language, state)).toBe(watchResultCopy[language][state]);
      }
    }
    expect(Object.keys(watchResultCopy.fr).sort()).toEqual(Object.keys(watchResultCopy.en).sort());
  });

  for (const language of languages) {
    for (const state of resultStates) {
      it(`${state} in ${language}: renders the shared result wording`, () => {
        const html = renderToStaticMarkup(createElement(WatchResultText, { state, language }));
        expect(html).toContain(watchResultCopy[language][state]);
      });
    }
  }

  it('Followed provisions reads the shared table and keeps no private copy', () => {
    const file = source('services/home/app/routes/policy-watch.tsx');
    expect(file).toContain('WatchResultText');
    for (const language of languages) {
      for (const state of ['never', 'quiet', 'predates'] as const) {
        expect(file).not.toContain(watchResultCopy[language][state]);
      }
    }
  });
});

/**
 * Which vocabulary parity applies to per surface.
 *
 * - Policy watch surfaces (the Watchlist and the Canada Gazette tab) render the
 *   four saved watch-state kinds.
 * - The Followed provisions tab renders check-result states. `unavailable` there
 *   is the check attempt's feed failure, not a saved result, so it keeps its own
 *   action copy.
 * - Procurement watches chains, not policy terms: its vocabulary is procurement
 *   event kinds (new/changed/planned/acan/awarded) plus unread, and
 *   watchEmptyState owns its empty states. It is excluded rather than forced
 *   onto a table that describes a different domain.
 */
const parityDomains = [
  { surface: 'policy watch surfaces (Watchlist, Canada Gazette tab)', vocabulary: 'saved watch-state kinds',
    entries: states as readonly string[], excluded: [] as readonly string[] },
  { surface: 'Followed provisions tab', vocabulary: 'check-result states',
    entries: ['never', 'quiet', 'predates'] as readonly string[], excluded: ['unavailable'] as readonly string[] },
  { surface: 'Procurement watch', vocabulary: 'procurement event kinds plus unread',
    entries: ['new', 'changed', 'planned', 'acan', 'awarded', 'unread'] as readonly string[],
    excluded: [...states, ...resultStates] as readonly string[] },
] as const;

describe('watch vocabulary domains', () => {
  it('documents the states each surface is held to', () => {
    expect(parityDomains.map(domain => domain.surface)).toEqual([
      'policy watch surfaces (Watchlist, Canada Gazette tab)',
      'Followed provisions tab',
      'Procurement watch',
    ]);
    expect(parityDomains[0].entries).toEqual(states);
    expect(parityDomains[1].entries).toEqual(['never', 'quiet', 'predates']);
    expect(parityDomains[1].excluded).toEqual(['unavailable']);
    expect(parityDomains[2].excluded).toEqual(expect.arrayContaining([...states, ...resultStates]));
    for (const domain of parityDomains) expect(domain.vocabulary).toBeTruthy();
  });

  it('Procurement watch keeps its own domain and adopts no policy watch string', () => {
    const file = source('services/home/app/workspace-procurement.tsx');
    // Procurement shares the time helper (the vocabulary ruling below), never a label.
    expect(file).not.toContain('watchStateLabels');
    expect(file).not.toContain('watchResultCopy');
    for (const language of languages) {
      for (const state of states) expect(file).not.toContain(watchStateLabels[language][state]);
      for (const state of resultStates) expect(file).not.toContain(watchResultCopy[language][state]);
    }
    for (const event of ['new', 'changed', 'planned', 'acan', 'awarded']) {
      expect(file).toContain(`${event}:`);
    }
  });
});

/**
 * Time display parity.
 *
 * One voice per surface used to mean one date format per surface: the
 * Watchlist already rendered Toronto, while the Followed provisions tab, the
 * Canada Gazette tab and Procurement rendered UTC (Procurement even appended a
 * literal ' UTC'). The product ruling is America/Toronto everywhere, so all
 * four now delegate to watchTime.
 */
describe('watch time parity', () => {
  const instant = '2026-12-03T14:30:00Z';
  const timeSurfaces = [
    ['workspace watchlist', 'services/home/app/routes/workspace-watchlist.tsx'],
    ['Followed provisions tab', 'services/home/app/routes/policy-watch.tsx'],
    ['Canada Gazette tab', 'services/home/app/policy-gazette-view.tsx'],
    ['Procurement watch', 'services/home/app/workspace-procurement.tsx'],
  ] as const;

  for (const language of languages) {
    it(`${language}: one instant reads the same on all four surfaces`, () => {
      const expected = watchTime(instant, language);
      // Same words from the same helper, whether it got an ISO string or epoch ms.
      expect(watchTime(instant, language)).toBe(expected);
      expect(watchTime(Date.parse(instant), language)).toBe(expected);
      // Toronto, not UTC: 14:30Z is 09:30 in December.
      expect(expected).toContain(language === 'fr' ? '09 h 30' : '9:30');
      for (const [name, sourcePath] of timeSurfaces) {
        const file = source(sourcePath);
        expect(file, name).toContain('watchTime');
        // No surface keeps a private formatter beside the shared one.
        expect(file, name).not.toContain('Intl.DateTimeFormat');
      }
    });
  }

  it('renders the DST boundary at Toronto wall-clock hours (EST then EDT)', () => {
    // 2026-03-08: 02:00 EST becomes 03:00 EDT.
    expect(watchTime('2026-03-08T06:59:00Z', 'en')).toContain('1:59 a.m.');
    expect(watchTime('2026-03-08T07:00:00Z', 'en')).toContain('3:00 a.m.');
    expect(watchTime('2026-03-08T06:59:00Z', 'fr')).toContain('01 h 59');
    expect(watchTime('2026-03-08T07:00:00Z', 'fr')).toContain('03 h 00');
  });

  it('keeps a date-only value on its calendar date in both languages', () => {
    // Intl reads '2026-12-09' as UTC midnight; Toronto would render December 8.
    expect(watchTime('2026-12-09', 'en')).toBe('Dec 9, 2026');
    expect(watchTime('2026-12-09', 'fr')).toBe('9 déc. 2026');
    expect(watchTime('2026-12-09T00:00:00Z', 'en')).toContain('Dec 8');
    expect(watchTime('2026-12-09T00:00:00Z', 'fr')).toContain('8 déc.');
  });
});
