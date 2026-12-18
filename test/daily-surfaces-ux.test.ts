import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, MemoryRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { ErrorBoundary as HomeErrorBoundary } from '../services/home/app/routes/workspace-home';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import WorkspaceWatchlistRoute, { ErrorBoundary as WatchlistErrorBoundary } from '../services/home/app/routes/workspace-watchlist';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceDigestPreview, workspaceDigestCopy, workspaceDigestPreviewHref } from '../services/home/app/workspace-digest-preview';
import { workspaceWatchCopy } from '../services/home/app/workspace-watch-copy';

const homeSource = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');
const digestSource = readFileSync(new URL('../services/home/app/workspace-digest-preview.tsx', import.meta.url), 'utf8');
const watchlistSource = readFileSync(new URL('../services/home/app/routes/workspace-watchlist.tsx', import.meta.url), 'utf8');
const watchServerSource = readFileSync(new URL('../services/home/app/workspace-watch.server.ts', import.meta.url), 'utf8');
const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');
const surfacesCss = readFileSync(new URL('../services/home/app/workspace-surfaces.css', import.meta.url), 'utf8');

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function renderWithMemory(element: ReactElement, initialEntries: string[]) {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries }, element));
}

function rule(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^$\{\}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(escaped + '\\s*\\{([^}]*)\\}', 'u').exec(css);
  return match?.[1] ?? '';
}

const watchlistEntry = {
  kind: 'gazette' as const,
  id: 'watch-1',
  file: { id: 'file-1', title: 'Fiscal measures with a deliberately long unbroken file title ' + 'F'.repeat(48) },
  title: 'A deliberately long unbroken watch term ' + 'W'.repeat(64),
  language: 'fr' as const,
  state: 'watching' as const,
  result: { state: 'gazette' as const, checkedAt: '2026-12-03T14:30:00Z', matchCount: 2, baseline: true, hasMore: true },
  followedAt: 1_700_000_000_000,
  sourceUrl: 'https://gazette.gc.ca/fixture',
};

function watchlistData(overrides: Record<string, unknown> = {}) {
  return {
    workspace: { id: 'team', canWritePolicy: true },
    items: [watchlistEntry],
    files: [{ id: 'file-1', title: 'Fiscal measures' }],
    after: null,
    next: null,
    filters: {},
    gazetteAvailable: true,
    statuteAvailable: true,
    ...overrides,
  };
}

async function renderWatchlist(loaderData: unknown, search = '') {
  const path = '/workspaces/team/watchlist';
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(WorkspaceWatchlistRoute as unknown as (props: { loaderData: unknown }) => ReactElement,
      { loaderData }),
  }]);
  const context = await handler.query(new Request(`https://civicsignal.test${path}${search}`));
  if (context instanceof Response) throw new Error('Expected a static watchlist route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

const digestCoverage = { files: [], fileCount: 0, filesTruncated: false, coverageTruncated: false };
const digestReady = { state: 'ready', groups: [], limit: 20, truncated: false, coverageLimited: false,
  digestMode: 'preview-only', deliveryEnabled: false, providerEnabled: false };
const digestCursor = { workspaceId: 'team', fileId: 'file-1', matchHighWater: 13, highWater: 66, afterPosition: 12, filters: {}, filterKey: 'fixture' };
const digestItem = {
  eventId: 'event-11', position: 11, source: 'gazette', language: 'fr', eventKind: 'corrected',
  sourceDate: { value: '2026-12-10', precision: 'day' }, firstObservedAt: '2026-12-16T22:30:00Z',
  sourceUrl: 'https://source.example/notice?edition=fr&revision=3#text', nativeId: 'notice-2026',
  revisionFingerprint: 'stored-revision-3', historyCursor: digestCursor,
};

describe('daily surfaces: Home and Inbox loading, error and retry states', () => {
  it('keeps streaming fallbacks and error panels honest with a safe same-URL retry', () => {
    expect(homeSource).toContain('return <div className="workspace-home-panel-loading" role="status" aria-live="polite">');
    expect(homeSource).toContain('aria-hidden="true"');
    expect(homeSource).toContain('function PanelError({ message, retry }: { message: string; retry: string })');
    expect(homeSource).toContain('<div className="workspace-home-panel-error" role="alert">');
    expect(homeSource).toContain('href={location.pathname + location.search}');
    expect(homeSource).toContain('{retry}');
    expect(homeSource.match(/errorElement=\{<PanelError/g)?.length).toBeGreaterThanOrEqual(7);
    expect(homeSource.match(/errorElement=\{null\}/g)).toHaveLength(1);
    expect(homeSource).toContain('<Suspense fallback={<PanelLoading message={t.loadingActivity} />}>');
    expect(homeSource).toContain('<Suspense fallback={<PanelLoading message={t.loadingWatch} />}>');
    expect(homeSource).toContain('<PanelLoading message={t.loadingBriefs} />');
    expect(homeSource).toContain('<PanelLoading message={t.loadingFiles} />');
    for (const key of ['activityUnavailable', 'watchUnavailable', 'briefsUnavailable', 'filesUnavailable', 'retry', 'pageUnavailableTitle', 'pageUnavailable', 'deniedTitle', 'denied', 'backToWorkspaces']) {
      expect(homeSource.match(new RegExp(`\\b${key}:`, 'g'))?.length, key).toBeGreaterThanOrEqual(2);
    }
    expect(homeSource).toContain("retry: 'Retry'");
    expect(homeSource).toContain("retry: 'Réessayer'");
  });

  it('adds a route error boundary and conditional review status without idle-empty live regions', () => {
    const retry = renderWithMemory(createElement(HomeErrorBoundary, { error: new Error('fixture failure') }), ['/workspaces/team?lang=fr']);
    expect(retry).toContain('role="alert"');
    expect(retry).toContain('Boîte de réception indisponible');
    expect(retry).toContain('Réessayez');
    expect(retry).toContain('href="/workspaces/team?lang=fr"');
    const digestRetry = renderWithMemory(createElement(HomeErrorBoundary, { error: new Error('fixture failure') }), ['/workspaces/team?digest=preview&lang=en']);
    expect(digestRetry).toContain('Digest preview unavailable');
    expect(digestRetry).toContain('href="/workspaces/team?digest=preview&amp;lang=en"');
    const denied = renderWithMemory(createElement(HomeErrorBoundary, {
      error: { status: 404, statusText: 'Not Found', internal: true, data: null },
    }), ['/workspaces/team?lang=en']);
    expect(denied).toContain('Workspace unavailable');
    expect(denied).toContain('href="/workspaces"');
    expect(homeSource).not.toContain('aria-live="polite">{announced ?');
    expect(homeSource).toContain('{announced && <p className="sr-only" role="status">{t.markedReviewed}</p>}');
    expect(homeSource).not.toMatch(/role="(status|alert)"[^>]*>\s*<\/p>/u);
  });

  it('preserves the personal unread boundary and shared workflow behavior', () => {
    expect(homeSource.indexOf('{t.unreadForYou}')).toBeLessThan(homeSource.indexOf('<PolicyFileWorkflow'));
    expect(homeSource).toContain('{inbox.workflowAvailable ? t.assignmentsShared : t.assignmentsBound}');
    expect(homeSource).toContain('import { PolicyFileWorkflow } from \'../policy-file-workflow\';');
    const actionSource = homeSource.slice(homeSource.indexOf('export async function action'), homeSource.indexOf('export function headers'));
    expect(actionSource).toContain('isPolicyWorkflowIntent(intent)');
    expect(actionSource.match(/markVisited\(/g)).toHaveLength(1);
    expect(actionSource.indexOf('return runPolicyFileWorkflowIntent')).toBeLessThan(actionSource.indexOf("if (intent !== 'review')"));
    expect(homeSource).not.toContain('review-file');
    expect(homeSource).not.toContain('mark-history-page-read');
    const copySource = homeSource.slice(homeSource.indexOf('const copy = {'), homeSource.indexOf('\ntype Language'));
    expect(copySource).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
  });
});

describe('daily surfaces: digest preview context and boundaries', () => {
  it('states preview-only, no-delivery and personal-unread boundaries in both languages', () => {
    expect(copyShape(workspaceDigestCopy.fr)).toEqual(copyShape(workspaceDigestCopy.en));
    for (const language of ['en', 'fr'] as const) {
      const copy = workspaceDigestCopy[language];
      expect(copy.previewBoundary).toContain(language === 'fr' ? 'Aperçu seulement' : 'Preview only');
      expect(copy.previewBoundary).toContain(language === 'fr' ? 'aucun courriel, avis ni récapitulatif planifié' : 'no email, notification or scheduled digest');
      expect(copy.previewBoundary).toContain(language === 'fr' ? 'ne marque rien comme lu' : 'does not mark anything as read');
      expect(copy.previewBoundary).not.toMatch(/will send|sera envoyé|opt[- ]in|abonnez/iu);
    }
    expect(digestSource).not.toContain('<form');
    expect(digestSource).not.toContain('type="checkbox"');
    expect(digestSource).not.toContain('name="delivery"');
    expect(digestSource).not.toContain('name="digest"');
  });

  it('renders source, formatted date, coverage context and a retry link without raw operator prose', () => {
    const preview = { ...digestReady, groups: [{ fileId: 'file-1', fileTitle: 'Fiscal measures', items: [digestItem] }] };
    const coverage = { files: [{ id: 'file-1', title: 'Fiscal measures', coverage: {
      state: 'gap', lastSuccessAt: null, configuredLanguages: ['fr'], missingLanguages: [],
      lanes: [{ source: 'gazette', language: 'fr', partition: 'regular', state: 'partial',
        lastObservationAt: digestItem.firstObservedAt, coverageThrough: null, runComplete: false, knownGapCount: 1 }],
    } }], fileCount: 1, filesTruncated: false, coverageTruncated: false };
    const html = renderWithMemory(createElement(WorkspaceDigestPreview, {
      workspaceId: 'team', language: 'en', preview, coverage,
    }), ['/workspaces/team?digest=preview']);
    expect(html).toContain('Source: Gazette');
    expect(html).toContain('Source edition: French');
    expect(html).toContain('Source-reported date');
    expect(html).toContain('Dec 10, 2026');
    expect(html).toContain('First observed');
    expect(html).toContain('Source record ID');
    expect(html).toContain('Source revision');
    expect(html).toContain('1 source change · Gazette');
    expect(html).toContain('Coverage: Coverage gap');
    expect(html).toContain('Partial check');
    expect(html).not.toContain('>2026-12-16T22:30:00Z<');
    expect(html).not.toContain('>2026-12-10<');
    expect(html).not.toContain('regular');
    expect(html).not.toContain('gazette');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('role="status"');
    const unavailable = renderWithMemory(createElement(WorkspaceDigestPreview, {
      workspaceId: 'team', language: 'en',
      preview: { state: 'unavailable', groups: [], limit: 20, truncated: false, coverageLimited: false }, coverage: digestCoverage,
    }), ['/workspaces/team?digest=preview']);
    expect(unavailable).toContain('role="alert"');
    expect(unavailable).toContain(`href="${workspaceDigestPreviewHref('team', 'en').replace('&', '&amp;')}"`);
    expect(unavailable).toContain('Retry');
    expect(unavailable).not.toContain('<form');
  });
});

describe('daily surfaces: Watchlist mobile overflow, states and labels', () => {
  it('uses wrapping, scroll-safe table containers and 44px focusable targets in CSS', () => {
    const watchlistRule = rule(surfacesCss, '.workspace-watchlist');
    expect(watchlistRule).toContain('min-inline-size: 0');
    expect(watchlistRule).toContain('max-inline-size: 100%');
    const containerRule = rule(surfacesCss, ".workspace-watchlist [data-slot='table-container']");
    expect(containerRule).toContain('max-inline-size: 100%');
    expect(containerRule).toContain('min-inline-size: 0');
    const termRule = rule(surfacesCss, '.workspace-watchlist-ellipsis');
    expect(termRule).toContain('min-block-size: 2.75rem');
    expect(termRule).toContain('min-inline-size: 2.75rem');
    expect(termRule).toContain('overflow-wrap: anywhere');
    expect(termRule).toContain('white-space: normal');
    expect(termRule).not.toContain('white-space: nowrap');
    expect(termRule).not.toContain('text-overflow: ellipsis');
    expect(rule(surfacesCss, '.workspace-watchlist-meta a')).toContain('min-block-size: 2.75rem');
    expect(rule(surfacesCss, '.workspace-watchlist-result')).toContain('max-inline-size: 100%');
    expect(rule(surfacesCss, '.workspace-watchlist a:focus-visible')).toContain('outline: 2px solid var(--ring)');
    expect(surfacesCss).toContain('@container (width < 36rem)');
    expect(surfacesCss).toContain('white-space: normal !important');
    expect(surfacesCss).toContain('overflow-wrap: anywhere');
    expect(surfacesCss).toContain(".workspace-watchlist [data-slot='table'] thead { display: none; }");
    expect(surfacesCss).toContain(".workspace-watchlist [data-slot='table'] tr { display: block; padding: .5rem .65rem; }");
  });

  it('renders accessible labeled rows in EN and FR and has no idle status region', async () => {
    const en = await renderWatchlist(watchlistData());
    expect(en).toContain('aria-label="Watch entries"');
    expect(en).toContain('tabindex="0"');
    expect(en).toContain('data-label="Term"');
    expect(en).toContain('data-label="File"');
    expect(en).toContain('aria-label="Official record · ' + watchlistEntry.title + '"');
    expect(en).toContain('target="_blank" rel="noopener noreferrer"');
    expect(en).toContain('lang="fr"');
    expect(en).toMatch(/aria-labelledby="([^"]+-watch) ([^"]+-file)"/u);
    expect(en).toContain('Watching');
    expect(en).toContain('French');
    expect(en).toContain('2 matches in this saved page');
    expect(en).not.toContain('role="status"');
    expect(en).not.toContain('role="alert"');

    const fr = await renderWatchlist(watchlistData(), '?lang=fr');
    expect(fr).toContain('Liste de veille');
    expect(fr).toContain('aria-label="Entrées de veille"');
    expect(fr).toContain('data-label="Terme"');
    expect(fr).toContain('data-label="Dossier"');
    expect(fr).toContain('Document officiel');
    expect(fr).toContain('En veille');
    expect(fr).toContain('2 résultats dans cette page enregistrée');
    expect(fr).toContain('Filtrer la liste de veille');
    expect(fr).toContain('État de la vérification');
    expect(fr).toContain('Français');
    expect(fr).not.toContain('role="status"');
    expect(fr).not.toContain('Watch entries');
  });

  it('keeps Gazette unavailability honest and offers conditional loading and same-URL retry states', async () => {
    const notice = await renderWatchlist(watchlistData({ gazetteAvailable: false }));
    expect(notice).toContain('role="status"');
    expect(notice).toContain(workspaceWatchCopy.en.capabilityUnavailable);
    expect(watchlistSource).toContain('const loading = navigation?.state === \'loading\' || navigation?.state === \'submitting\';');
    expect(watchlistSource).toContain('aria-busy={loading || undefined}');
    expect(watchlistSource).toContain('{loading && <p className="workspace-watchlist-loading" role="status">{t.loading}</p>}');
    expect(watchlistSource).toContain('export function ErrorBoundary({ error }: { error: unknown })');
    expect(watchlistSource).toContain('href={location.pathname + location.search}');
    expect(watchlistSource).not.toMatch(/role="status"[^>]*>\s*<\/p>/u);
    const error = renderWithMemory(createElement(WatchlistErrorBoundary, { error: new Error('fixture failure') }),
      ['/workspaces/team/watchlist?state=completed&lang=fr']);
    expect(error).toContain('role="alert"');
    expect(error).toContain('Liste de veille indisponible');
    expect(error).toContain('Réessayez');
    expect(error).toContain('href="/workspaces/team/watchlist?state=completed&amp;lang=fr"');
    const denied = renderWithMemory(createElement(WatchlistErrorBoundary, {
      error: { status: 404, statusText: 'Not Found', internal: true, data: null },
    }), ['/workspaces/team/watchlist?lang=en']);
    expect(denied).toContain('Workspace unavailable');
    expect(denied).toContain('href="/workspaces"');
    expect(copyShape(workspaceWatchCopy.fr)).toEqual(copyShape(workspaceWatchCopy.en));
    for (const language of ['en', 'fr'] as const) {
      for (const value of Object.values(workspaceWatchCopy[language])) {
        if (typeof value === 'string') expect(value.trim().length).toBeGreaterThan(0);
      }
    }
    expect(watchlistSource).not.toContain('Intl.DateTimeFormat');
    expect(watchlistSource).toContain('<WatchStateBadge state={entry.state} language={language} />');
    expect(watchlistSource).toContain('summarizeWorkspaceWatch(entry.result, t, { state: entry.state, canCheck })');
    expect(watchServerSource).toContain('export async function checkWatchedProvision');
    expect(watchServerSource).toContain('watchChangeResponse.safeParse');
    expect(watchServerSource).not.toMatch(/notification|digest|all[- ]clear/iu);
  });
});

describe('daily surfaces: cross-surface consistency', () => {
  it('shares focus, touch-target and error styles across Home, digest and Watchlist', () => {
    for (const css of [homeCss, surfacesCss]) {
      expect(css).toContain('overflow-wrap: anywhere');
      expect(css).toContain('min-block-size: 2.75rem');
      expect(css).toContain('outline: 2px solid var(--ring)');
    }
    expect(homeCss).toContain('.workspace-surface-error {');
    expect(homeCss).toContain('.workspace-surface-error a:focus-visible');
    expect(homeCss).toContain('.workspace-digest-preview a:focus-visible');
    expect(homeCss).toContain('.workspace-digest-source-link');
    expect(rule(homeCss, '.workspace-surface-error a:not([data-slot=\'button\'])')).toContain('min-block-size: 2.75rem');
    expect(rule(homeCss, '.workspace-digest-boundary')).toContain('overflow-wrap: anywhere');
    expect(rule(homeCss, '.workspace-home-panel-error a')).toContain('min-block-size: 2.75rem');
    expect(surfacesCss).toContain('.workspace-watchlist-loading');
  });

  it('keeps copy parity, honest unavailable states and no delivery or notification additions', () => {
    for (const copy of [workspaceDigestCopy, workspaceWatchCopy]) {
      expect(copyShape(copy.fr)).toEqual(copyShape(copy.en));
    }
    expect(homeSource.slice(homeSource.indexOf('const copy = {'), homeSource.indexOf('\ntype Language')))
      .not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
    expect(JSON.stringify(workspaceDigestCopy.en)).not.toMatch(/all[- ]clear|\bverified\b|\blate\b/iu);
    expect(JSON.stringify(workspaceWatchCopy.en)).not.toMatch(/all[- ]clear|\bverified\b|\blate\b/iu);
    expect(watchlistSource).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard/iu);
    for (const source of [homeSource, digestSource, watchlistSource]) {
      expect(source).not.toMatch(/subscribe|newsletter|opt[- ]in|deliveryEnabled|providerEnabled|type="checkbox"/iu);
    }
    expect(digestSource).toContain("previewBoundary: 'Preview only: no email, notification or scheduled digest is sent.");
    expect(digestSource).toContain("previewBoundary: 'Aperçu seulement : aucun courriel, avis ni récapitulatif planifié n’est envoyé.");
    expect(homeSource).toContain("pageUnavailable: 'This view could not load.");
    expect(watchlistSource).toContain('workspace-watchlist-loading');
    expect(watchlistSource).not.toContain('method="post"');
  });
});
