import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, MemoryRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { buildFeedWeekChange, type FeedRecord } from '../src/web/policy-file-feed';
import type { PolicyFileEvent, PolicyFileEventPage } from '../src/web/policy-file-events.server';
import type { WorkspaceFeedFile, WorkspaceFeedResult, WorkspaceFeedRow } from '../src/web/workspace-feed';
import { copy as feedCopy } from '../services/home/app/policy-file-feed-copy';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { PolicyFileFeed } from '../services/home/app/policy-file-feed';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { PolicyFileHistory } from '../services/home/app/policy-file-history';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { PolicyReaderSheet } from '../services/home/app/policy-reader-sheet';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceFeedView } from '../services/home/app/workspace-feed-page';

const appDir = (name: string) => readFileSync(new URL('../services/home/app/' + name, import.meta.url), 'utf8');

function cssRule(source: string, selector: string): string {
  let start = source.indexOf(selector);
  while (start >= 0) {
    let before = start - 1;
    while (before >= 0 && (source[before] === ' ' || source[before] === '\t')) before -= 1;
    if (before < 0 || source[before] === '\n') break;
    start = source.indexOf(selector, start + selector.length);
  }
  if (start < 0) throw new Error('missing selector ' + selector);
  const open = source.indexOf('{', start + selector.length);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] !== '}') continue;
    depth -= 1;
    if (depth === 0) return source.slice(open + 1, index);
  }
  throw new Error('unterminated rule ' + selector);
}

const record: FeedRecord = {
  source: 'gazette', kind: 'notice', recordKey: 'gazette:ux-1', title: 'Gazette consultation notice',
  meta: { type: 'Notice', language: 'en', date: '2026-12-15', officialUrl: 'https://gazette.example/ux-1' },
  excerpt: undefined, matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: true, tracked: false,
  reader: { path: '', contentState: 'metadata-only' },
};

async function renderFileFeed(search: string, language: 'en' | 'fr' = 'en', rows: FeedRecord[] = [record]) {
  const path = '/workspaces/ws/files/f';
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(PolicyFileFeed, {
      language, flagsEnabled: false, readerEnabled: true, setupHref: '/setup', canWrite: false, canBrief: false,
      briefReady: true, lookupAvailable: false,
      criteria: { question: 'What changed?', termEn: 'electricity', termFr: 'electricite' },
      feed: {
        rows, coverage: [], hasCriteria: true, hiddenExclusionCount: 0, comingUpKeys: [], dismissals: [],
        checkedAt: null, weekChange: buildFeedWeekChange(rows, []),
      },
    }),
  }]);
  const context = await handler.query(new Request('https://civicsignal.test' + path + search));
  if (context instanceof Response) throw new Error('Expected static feed route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

const fileSnapshot = { workspaceId: 'ws', fileId: 'f', highWater: 11, matchHighWater: 0, filters: {}, filterKey: '{}' };

function historyEvent(overrides: Partial<PolicyFileEvent> = {}): PolicyFileEvent {
  return {
    eventId: 'evt-11', workspaceId: 'ws', fileId: 'f', position: 11, source: 'gazette', nativeId: 'SOR/2026-1',
    language: 'en', revisionFingerprint: 'fp-2', eventKind: 'corrected', jurisdiction: 'federal', session: '45-1',
    sourceUrl: 'https://gazette.example/notice-11',
    published: { value: '2026-12-10', precision: 'day', timezone: null }, effective: null, event: null,
    firstObservedAt: '2026-12-16T18:00:00.000Z', predecessorFingerprint: 'fp-1',
    payload: { label: 'payload-only-marker' },
    before: { title: 'Old title', status: 'proposed' }, after: { title: 'New title', status: 'final' },
    provenance: { adapter: 'gazette-route' }, readAt: null, ...overrides,
  };
}

function historyPage(events: PolicyFileEvent[]): PolicyFileEventPage {
  return { snapshot: fileSnapshot, events, matchObservations: [], matchObservationsTruncatedPositions: [], nextCursor: null };
}

async function renderHistory(page: PolicyFileEventPage | null, state: 'ready' | 'invalid-cursor' | 'unavailable',
  language: 'en' | 'fr' = 'en', focusEventPosition: number | null = null) {
  const path = '/workspaces/ws/files/f';
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(PolicyFileHistory, {
      page, cursor: null, state, language, focusEventPosition,
      eventWorkflow: { available: false, states: {} }, canWrite: false, assignableMembers: [],
    }),
  }]);
  const context = await handler.query(new Request('https://civicsignal.test' + path));
  if (context instanceof Response) throw new Error('Expected static history route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

const workspaceId = 'ws';
const file: WorkspaceFeedFile = {
  id: 'alpha', title: 'Clean electricity', state: 'available', hasCriteria: true,
  coverage: [
    { source: 'gazette', state: 'partial' },
    { source: 'note', state: 'covered' },
  ],
  observation: {
    outcome: 'partial', attemptedAt: '2026-12-16T12:00:00Z', lastSuccessAt: '2026-12-16T12:00:00Z',
    coverageThrough: null, latestDocumentAt: '2026-12-15', monitoredLanguages: ['en', 'fr'],
  },
  checkedAt: '2026-12-16T12:00:00Z', rowCount: 1, truncated: false, hiddenExclusionCount: 0, dismissedCount: 0,
};
const crossRow: WorkspaceFeedRow = {
  fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'note:ux-1', source: 'note', kind: 'Note',
  title: 'Source note', meta: { type: 'Shared note', date: '2026-12-13', dateISO: '2026-12-13', language: 'en' },
  officialUrl: 'https://example.test/note', matchReasons: ['structural-link'], flags: [], dismissed: false,
  saved: true, tracked: false, readerContentState: 'full', readerExcerpt: 'Source body.',
};
const crossData: WorkspaceFeedResult = {
  files: [file], rows: [crossRow], fileCount: 1, fileLimit: 12, filesTruncated: false,
  rowLimit: 60, totalRowCount: 1, rowsTruncated: false, language: 'en',
  generatedAt: '2026-12-17T12:00:00Z',
};

describe('feed reader dialog accessibility and long-content resilience', () => {
  const css = appDir('app.css');
  const readerSource = appDir('policy-reader-sheet.tsx');

  it('marks the reader dialog with the app language and modal semantics while keeping source-language content marked', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ['/workspaces/ws/feed?lang=fr&reader=note%3Aux-1'] },
      createElement(WorkspaceFeedView, { workspaceId, data: { ...crossData, language: 'fr' }, language: 'fr', readerEnabled: true })));
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).toContain('<dialog');
    expect(html).toContain('lang="fr" aria-modal="true"');
    expect(html).toContain('<h2 id="policy-reader-title" lang="en">Source note</h2>');
    expect(html).toContain('Fermer');
    expect(html).toContain('Copier la référence');
    expect(html).not.toContain('>Close<');
  });

  it('renders an explicit metadata-only reader without edit affordances when read-only', () => {
    const html = renderToStaticMarkup(createElement(MemoryRouter, null,
      createElement(PolicyReaderSheet, {
        open: true, language: 'en', onClose: () => undefined, unavailable: undefined,
        record: {
          language: 'en', sourceLanguage: 'en', recordKey: 'gazette:ux-1', caption: 'Gazette · notice', sourceType: 'Notice',
          title: 'A very long source title that still has to wrap inside a narrow 320px reader sheet without clipping',
          meta: 'Notice · 15 Dec 2026', contentState: 'metadata-only', body: null,
          notice: 'Metadata only — no description is stored here.', sourceDate: '15 Dec 2026',
          metadata: [{ label: 'Registration number', value: 'SOR/2026-1234567890-very-long-value-without-spaces' }],
          related: [], officialUrl: 'https://gazette.example/ux-1',
        },
      })));
    expect(html).toContain('lang="en" aria-modal="true"');
    expect(html).toContain('Metadata only — no description is stored here.');
    expect(html).not.toContain('policy-reader-body');
    expect(html).not.toContain('save-source-evidence');
    expect(html).not.toContain('add-source-to-brief');
    expect(html).toContain('Copy citation');
    expect(html).toContain('Official source (external)');
  });

  it('preserves dialog focus, escape, backdrop and return-focus wiring and wraps long reader content in CSS', () => {
    expect(readerSource).toContain('dialog.showModal()');
    expect(readerSource).toContain('closeRef.current?.focus()');
    expect(readerSource).toContain('returnFocus?.focus({ preventScroll: true })');
    expect(readerSource).toContain('onCancel={event => { event.preventDefault(); close(); }}');
    expect(readerSource).toContain('if (event.target === dialogRef.current) close()');
    expect(readerSource).toContain('copied === \'copied\' && <span className="sr-only" role="status">{labels.copied}</span>');

    const sheet = cssRule(css, '.policy-reader-sheet');
    expect(sheet).toContain('overflow-y: auto');
    expect(sheet).toContain('overscroll-behavior: contain');
    expect(sheet).toContain('max-inline-size: 100%');
    expect(cssRule(css, '.policy-reader-panel')).toContain('overflow-wrap: anywhere');
    expect(cssRule(css, '.policy-reader-head h2')).toContain('overflow-wrap: anywhere');
    expect(cssRule(css, '.policy-reader-official')).toContain('min-block-size: 44px');
    expect(cssRule(css, '.policy-reader-primary')).toContain('min-block-size: 44px');
    expect(css).toContain('@media (max-width: 24rem)');
    expect(css).toContain('.policy-reader-metadata > div { grid-template-columns: minmax(0, 1fr); gap: .15rem; }');
  });
});

describe('file feed filter clarity and empty-state recovery', () => {
  const feedSource = appDir('policy-file-feed.tsx');

  it('counts every active URL filter and offers a Clear filters action in the panel', async () => {
    const html = await renderFileFeed('?type=gazette&saved=saved&from=2026-12-01&excluded=1', 'en');
    expect(html).toContain('role="search" aria-label="Filters"');
    expect(html).toContain('<summary>Filters · 4</summary>');
    expect(html).toContain('>Clear filters</button>');
    expect(html).toContain('value="gazette"');
    expect(feedCopy.en.clearFilters).toBe('Clear filters');
    expect(feedCopy.fr.clearFilters).toBe('Effacer les filtres');
    expect(feedSource).toContain("for (const key of ['type', 'committee', 'flag', 'language', 'from', 'to', 'saved', 'excluded']) next.delete(key);");
  });

  it('renders a filtered empty state with a Clear filters recovery action in EN and FR', async () => {
    const english = await renderFileFeed('?flag=review', 'en');
    expect(english).toContain('No matches for these filters.');
    expect(english).toContain('>Clear filters</button>');
    expect(english).not.toContain('No matches in the covered sources.');
    const french = await renderFileFeed('?lang=fr&flag=review', 'fr');
    expect(french).toContain('Aucun résultat pour ces filtres.');
    expect(french).toContain('>Effacer les filtres</button>');
    const all = await renderFileFeed('', 'en');
    expect(all).not.toContain('>Clear filters</button>');
    expect(all).not.toContain('Filters ·');
  });

  it('uses unique ids for the dismiss reason field across repeated audit rows', () => {
    expect(feedSource).toContain('const dismissId = useId();');
    expect(feedSource).toContain('htmlFor={' + String.fromCharCode(96) + 'dismiss-reason-' + '${dismissId}' + String.fromCharCode(96) + '}');
    expect(feedSource).toContain('id={' + String.fromCharCode(96) + 'dismiss-reason-' + '${dismissId}' + String.fromCharCode(96) + '}');
    expect(feedSource).not.toContain('dismiss-reason-${record.recordKey}');
  });
});

describe('history hierarchy, unread scan and error recovery', () => {
  const css = appDir('workspace-surfaces.css');
  const historySource = appDir('policy-file-history.tsx');

  it('shows a visible event position and read data attribute without changing deep-link anchors', async () => {
    const unread = await renderHistory(historyPage([historyEvent()]), 'ready', 'en', 11);
    expect(unread).toContain('data-read="false"');
    expect(unread).toContain('class="policy-file-history-position">#11</span>');
    expect(unread).toContain('data-deep-link-target="true"');
    expect(unread).toContain('id="policy-file-event-11"');
    expect(unread).not.toContain('role="status"');
    expect(unread).not.toContain('role="alert"');
    const read = await renderHistory(historyPage([historyEvent({ readAt: '2026-12-17T01:05:00.000Z' })]), 'ready');
    expect(read).toContain('data-read="true"');
    expect(historySource).toContain('aria-busy={loadingEarlier || undefined}');
  });

  it('adds a direct retry link to the history unavailable and invalid-cursor alert states', async () => {
    const unavailable = await renderHistory(null, 'unavailable', 'en');
    expect(unavailable).toContain('role="alert"');
    expect(unavailable).toContain('Durable history is unavailable right now.');
    expect(unavailable).toContain('href="/workspaces/ws/files/f"');
    expect(unavailable).toContain('Refresh history for newer events');
    expect(unavailable.match(/Refresh history for newer events/g)).toHaveLength(1);
    expect(unavailable).toContain('data-slot="button"');
    expect(unavailable).toContain('policy-file-history-action');
    const invalid = await renderHistory(null, 'invalid-cursor', 'fr');
    expect(invalid).toContain('Impossible de confirmer la page d’historique affichée.');
    expect(invalid).toContain('Actualiser l’historique pour voir les nouveaux événements');
    expect(invalid.match(/Actualiser l’historique pour voir les nouveaux événements/g)).toHaveLength(1);
    expect(historySource).toContain("className={buttonVariants({ variant: 'outline', size: 'touch', className: 'policy-file-history-action' })}");
    expect(historySource).toContain("{state === 'ready' && page && <p><Link data-slot=\"button\"");
  });

  it('styles timeline cards, metadata rows and 320px wrapping without banned font one-offs', () => {
    expect(cssRule(css, '.policy-file-history-list')).toContain('list-style: none');
    expect(cssRule(css, '.policy-file-history-event > article')).toContain('border: 1px solid var(--border)');
    expect(cssRule(css, ".policy-file-history-event[data-read='false'] > article")).toContain('border-inline-start: 3px solid var(--primary)');
    const meta = cssRule(css, '.policy-file-history-metadata');
    expect(meta).toContain('grid-template-columns: minmax(6rem, 10rem) minmax(0, 1fr)');
    expect(meta).toContain('min-inline-size: 0');
    expect(cssRule(css, '.policy-file-history-metadata a')).toContain('min-block-size: 44px');
    expect(cssRule(css, '.policy-file-history-disclosure > summary')).toContain('min-block-size: 44px');
    expect(css).toContain('.policy-file-history-metadata { grid-template-columns: minmax(0, 1fr); gap: .1rem; }');
    expect(css).toContain(".policy-file-history > [role='alert']");
  });
});

describe('policy-file shell jump navigation, notes and criteria polish', () => {
  const routeSource = appDir('routes/policy-file.tsx');
  const feedSource = appDir('policy-file-feed.tsx');
  const historySource = appDir('policy-file-history.tsx');
  const evidenceSource = appDir('policy-file-evidence.tsx');
  const criteriaSource = appDir('policy-file-criteria.tsx');
  const settingsSource = appDir('routes/policy-file-settings.tsx');
  const css = appDir('app.css');

  it('adds section anchors and an accessible jump navigation for the main flow only when not editing criteria', () => {
    for (const id of ['policy-file-feed', 'policy-file-history', 'policy-file-evidence', 'policy-file-notes']) {
      expect(routeSource).toContain('href="#' + id + '"');
    }
    expect(feedSource).toContain('id="policy-file-feed"');
    expect(historySource).toContain('id="policy-file-history"');
    expect(evidenceSource).toContain('id="policy-file-evidence"');
    expect(routeSource).toContain('id="policy-file-notes"');
    expect(routeSource).toContain('{!criteriaEditMode && <nav className="policy-file-jump" aria-label={t.jumpTo}>');
    const nav = routeSource.slice(routeSource.indexOf('<nav className="policy-file-jump"'), routeSource.indexOf('</nav>', routeSource.indexOf('<nav className="policy-file-jump"')));
    expect(nav.indexOf('jumpFeed')).toBeLessThan(nav.indexOf('jumpHistory'));
    expect(nav.indexOf('jumpHistory')).toBeLessThan(nav.indexOf('jumpEvidence'));
    expect(nav.indexOf('jumpEvidence')).toBeLessThan(nav.indexOf('jumpNotes'));
    expect(nav).not.toContain('policy-file-watch-setup');
    expect(routeSource).toContain('<footer className="policy-file-footer">');
    expect(routeSource).toContain('<details id="policy-file-watch-setup" className="policy-file-setup-disclosure">');
    expect(routeSource).toContain('id="policy-file-watch-setup-title"');
    expect(routeSource).toContain("jumpTo: 'Jump to section'");
    expect(routeSource).toContain("jumpTo: 'Aller à la section'");
    expect(routeSource).toContain('focusTarget.tabIndex = -1;');
    expect(routeSource).toContain('focusTarget.focus({ preventScroll: true });');
    expect(cssRule(css, '.policy-file-jump > a')).toContain('min-block-size: 44px');
    expect(css).toContain('#policy-file-feed,');
    const surfaces = appDir('workspace-surfaces.css');
    expect(surfaces).toContain('@container (inline-size >= 52rem)');
    expect(surfaces).toContain('.policy-file-grid > .policy-notes-section');
    expect(cssRule(surfaces, '.policy-file-setup-disclosure > summary')).toContain('min-block-size: 44px');
    expect(routeSource).toContain('<summary><h2 id="policy-file-watch-setup-title">{t.watchSetup}</h2></summary>');
  });

  it('lets the note form cancel, focuses an invalid field and returns focus to the trigger after save or cancel', () => {
    expect(routeSource).toContain("cancel: 'Cancel'");
    expect(routeSource).toContain("cancel: 'Annuler'");
    expect(routeSource).toContain('onPress={onCancel}>{t.cancel}</Button>');
    expect(routeSource).toContain("const field = data.fields.citation ? 'citation' : data.fields.sourceUrl ? 'sourceUrl' : null;");
    expect(routeSource).toContain('formRef.current?.querySelector<HTMLElement>');
    expect(routeSource).toContain('noteTriggerRef.current?.focus({ preventScroll: true })');
    expect(routeSource).toContain("{result && <p role={'error' in result ? 'alert' : 'status'}>{'error' in result ? (result.error === 'invalid' ? t.invalid : t[result.error]) : t.saved}</p>}");
    expect(cssRule(css, '.workspace-note-actions')).toContain('display: flex');
  });

  it('focuses the criteria preview and first invalid field while styling preview stats with the shared summary pattern', () => {
    expect(criteriaSource).toContain('previewRef.current?.focus()');
    expect(criteriaSource).toContain('const field = first ? document.getElementById(');
    expect(criteriaSource).toContain('className="workspace-section policy-criteria"');
    expect(criteriaSource).toContain('className="policy-criteria-preview"');
    expect(criteriaSource).toContain('<dl className="policy-setup-summary">');
    expect(criteriaSource).toContain('aria-busy={busy || undefined}');
    expect(cssRule(css, '.policy-criteria-preview')).toContain('overflow-wrap: anywhere');
    expect(cssRule(css, '.policy-criteria form fieldset')).toContain('min-inline-size: 0');
  });

  it('keeps active tabs readable at 320px and surfaces structural-link failures as alerts', () => {
    const tabs = cssRule(css, '.policy-file-tabs > a');
    expect(tabs).toContain('overflow-wrap: anywhere');
    expect(tabs).toContain('min-block-size: 44px');
    const active = cssRule(css, ".policy-file-tabs > a[aria-current='page']");
    expect(active).toContain('font-weight: 650');
    expect(active).toContain('border-block-end-color: var(--primary)');
    expect(css).toContain('.policy-file-tabs { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 1rem; inline-size: 100%; }');
    expect(cssRule(css, '.policy-file-header-main > a')).toContain('min-block-size: 44px');
    expect(settingsSource).toContain("role={noticeIsError ? 'alert' : 'status'}");
    expect(settingsSource).toContain('<p className="muted" role="alert">{t.linkUnavailable}</p>');
  });
});
