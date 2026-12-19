import { readFileSync } from 'node:fs';
import { createElement, type ComponentType, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

type ErrorBoundaryProps = { error: unknown };
type CopyPair = { en: Record<string, unknown>; fr: Record<string, unknown> };

const calendarRoute = await vi.importActual('../services/home/app/routes/workspace-calendar.tsx') as {
  copy: CopyPair;
  LiveProceedings: ComponentType<{ live: unknown; language: 'en' | 'fr'; scheduledToday: boolean; retryHref?: string }>;
  ErrorBoundary: ComponentType<ErrorBoundaryProps>;
};
const sourcesRoute = await vi.importActual('../services/home/app/routes/workspace-sources.tsx') as {
  copy: CopyPair;
  ErrorBoundary: ComponentType<ErrorBoundaryProps>;
};
const recordsRoute = await vi.importActual('../services/home/app/routes/workspace-source-records.tsx') as {
  workspaceSourceRecordsCopy: CopyPair;
};
const policyWatchRoute = await vi.importActual('../services/home/app/routes/policy-watch.tsx') as {
  copy: CopyPair;
  ErrorBoundary: ComponentType<ErrorBoundaryProps>;
};
const liveRoute = await vi.importActual('../services/home/app/routes/workspace-live.tsx') as {
  copy: CopyPair;
  ErrorBoundary: ComponentType<ErrorBoundaryProps>;
};
const publicRoute = await vi.importActual('../services/home/app/routes/parlvu-public.tsx') as {
  copy: CopyPair;
};
const clipsRoute = await vi.importActual('../services/home/app/policy-file-clips.tsx') as {
  clipCiteCopy: CopyPair;
};

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const calendarSource = source('services/home/app/routes/workspace-calendar.tsx');
const calendarCss = source('services/home/app/workspace-calendar.css');
const calendarLiveSource = source('services/home/app/calendar-live.ts');
const sourcesSource = source('services/home/app/routes/workspace-sources.tsx');
const recordsSource = source('services/home/app/routes/workspace-source-records.tsx');
const sourceRecordsCss = source('services/home/app/workspace-source-records.css');
const policyWatchSource = source('services/home/app/routes/policy-watch.tsx');
const liveSource = source('services/home/app/routes/workspace-live.tsx');
const liveCss = source('services/home/app/workspace-live.css');
const publicSource = source('services/home/app/routes/parlvu-public.tsx');
const transcriptSource = source('services/home/app/parlvu-transcript.tsx');
const marksPanelSource = source('services/home/app/parlvu-marks-panel.tsx');
const clipsSource = source('services/home/app/policy-file-clips.tsx');
const parlvuCss = source('services/home/app/parlvu.css');

function nested(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined;
}

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function renderError(Component: ComponentType<ErrorBoundaryProps>, error: unknown, entry: string) {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [entry] },
    createElement(Component, { error }) as ReactElement));
}

function rule(css: string, selector: string) {
  const start = css.indexOf(selector + ' {');
  if (start === -1) return '';
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return close === -1 ? '' : css.slice(open + 1, close);
}

describe('daily utilities: EN/FR copy parity and honest states', () => {
  it('keeps every edited copy object in EN/FR parity', () => {
    for (const [name, copy] of [
      ['calendar route', calendarRoute.copy],
      ['sources route', sourcesRoute.copy],
      ['source records route', recordsRoute.workspaceSourceRecordsCopy],
      ['policy watch route', policyWatchRoute.copy],
      ['live route', liveRoute.copy],
      ['public ParlVu route', publicRoute.copy],
      ['clip cite copy', clipsRoute.clipCiteCopy],
    ] as const) {
      expect(copyShape(copy.fr), name).toEqual(copyShape(copy.en));
      expect(Object.keys(copy.fr).sort()).toEqual(Object.keys(copy.en).sort());
    }
  });

  it('keeps new error copy truthful about unchanged data and retry', () => {
    for (const copy of [calendarRoute.copy, sourcesRoute.copy, liveRoute.copy]) {
      expect(String(copy.en.loadError)).toMatch(/unchanged/i);
      expect(String(copy.en.loadError)).toMatch(/try again/i);
      expect(String(copy.fr.loadError)).toMatch(/inchang/i);
      expect(String(copy.en.loadError)).not.toMatch(/all[- ]clear|verified|late/iu);
      expect(String(copy.fr.loadError)).not.toMatch(/tout est (en ordre|correct)|vérifié|retard/iu);
    }
    expect(String(nested(nested(calendarRoute.copy.en, 'live'), 'timezone'))).toContain('Ottawa time');
    expect(String(nested(nested(calendarRoute.copy.fr, 'live'), 'timezone'))).toContain('heure d’Ottawa');
    for (const copy of [policyWatchRoute.copy, liveRoute.copy, sourcesRoute.copy]) {
      expect(String(copy.en.backToWorkspaces)).toBeTruthy();
      expect(String(copy.fr.backToWorkspaces)).toBeTruthy();
    }
  });
});

describe('daily utilities: error boundaries, retry and denied states', () => {
  it.each([
    { name: 'calendar', Component: calendarRoute.ErrorBoundary, enTitle: 'Calendar unavailable', frTitle: 'Calendrier indisponible', enRetry: 'Retry', frRetry: 'Réessayer' },
    { name: 'sources', Component: sourcesRoute.ErrorBoundary, enTitle: 'Sources unavailable', frTitle: 'Sources indisponibles', enRetry: 'Retry', frRetry: 'Réessayer' },
    { name: 'live', Component: liveRoute.ErrorBoundary, enTitle: 'Live proceedings unavailable', frTitle: 'Séance en direct indisponible', enRetry: 'Retry', frRetry: 'Réessayer' },
    { name: 'policy watch', Component: policyWatchRoute.ErrorBoundary, enTitle: 'Followed provisions unavailable', frTitle: 'Dispositions suivies indisponibles', enRetry: 'Retry', frRetry: 'Réessayer' },
  ])('$name renders a same-URL retry and a denied link', ({ Component, enTitle, frTitle, enRetry, frRetry }) => {
    const path = '/workspaces/team/watchlist?state=completed&lang=fr';
    const en = renderError(Component, new Error('fixture failure'), path.replace('lang=fr', 'lang=en'));
    expect(en).toContain('role="alert"');
    expect(en).toContain(enTitle);
    expect(en).toContain(enRetry);
    expect(en).toContain('href="/workspaces/team/watchlist?state=completed&amp;lang=en"');
    const fr = renderError(Component, new Error('fixture failure'), path);
    expect(fr).toContain('role="alert"');
    expect(fr).toContain(frTitle);
    expect(fr).toContain(frRetry);
    expect(fr).toContain('href="/workspaces/team/watchlist?state=completed&amp;lang=fr"');
    const denied = renderError(Component, { status: 404, statusText: 'Not Found', internal: true, data: null },
      '/workspaces/team/calendar?lang=en');
    expect(denied).toContain('Workspace unavailable');
    expect(denied).toContain('href="/workspaces"');
  });

  it('wires conditional loading regions and no idle empty live regions on the edited routes', () => {
    expect(calendarSource).toContain("aria-busy={loading || undefined}");
    expect(calendarSource).toContain("{loading && <p className=\"workspace-calendar-loading\" role=\"status\">{t.loading}</p>}");
    expect(sourcesSource).toContain("aria-busy={loading || undefined}");
    expect(sourcesSource).toContain("{loading && <p className=\"workspace-source-loading\" role=\"status\">{t.loading}</p>}");
    expect(liveSource).toContain("aria-busy={loading || undefined}");
    expect(liveSource).toContain("{loading && <p className=\"workspace-live-loading\" role=\"status\">{t.loading}</p>}");
    expect(policyWatchSource).toContain("{loading && <p className=\"muted\" role=\"status\">{t.loading}</p>}");
    for (const file of [calendarSource, sourcesSource, liveSource, policyWatchSource]) {
      expect(file).not.toMatch(/role="(status|alert)"[^>]*>\s*<\/p>/u);
    }
  });
});

describe('daily utilities: calendar live clarity', () => {
  it('labels Ottawa time and offers a retry when live information is unavailable', () => {
    const html = renderToStaticMarkup(createElement(calendarRoute.LiveProceedings, {
      live: { state: 'unavailable' }, language: 'en', scheduledToday: false,
      retryHref: '/workspaces/team/calendar?week=2026-12-07',
    }));
    expect(html).toContain('Live information is unavailable right now.');
    expect(html).toContain('id="calendar-live-timezone"');
    expect(html).toContain('Ottawa time');
    expect(html).toContain('href="/workspaces/team/calendar?week=2026-12-07"');
    expect(html).toContain('aria-label="Retry live information"');
    const fr = renderToStaticMarkup(createElement(calendarRoute.LiveProceedings, {
      live: { state: 'unavailable' }, language: 'fr', scheduledToday: false,
      retryHref: '/workspaces/team/calendar?lang=fr',
    }));
    expect(fr).toContain('heure d’Ottawa');
    expect(fr).toContain('Réessayer les renseignements en direct');
    const ready = renderToStaticMarkup(createElement(calendarRoute.LiveProceedings, {
      live: { state: 'ready', sessions: [{
        id: '46229:2026-12-07', title: 'HoC Sitting No. 180', venue: 'West Block - Chamber',
        scheduledStartAt: '2026-12-07T11:00:00', actualStartAt: null, actualEndAt: null,
        status: 'live', live: true, stale: false, playerUrl: 'https://parlvu.parl.gc.ca/test',
        lastSeenAt: 0, hansard: null,
      }] }, language: 'en', scheduledToday: true,
      retryHref: '/workspaces/team/calendar',
    }));
    expect(ready).toContain('aria-describedby="calendar-live-timezone"');
    expect(ready).not.toContain('Retry live information');
  });

  it('keeps calendar focus, touch targets and wrapping rules', () => {
    expect(calendarCss).toContain('overflow-wrap: anywhere');
    expect(rule(calendarCss, '.workspace-calendar-live-state a')).toContain('min-block-size: 2.75rem');
    expect(calendarCss).toContain('.workspace-calendar-sitting > a:focus-visible');
    expect(calendarCss).toContain('.workspace-calendar-live-timezone');
    expect(calendarCss).toContain('outline: 2px solid var(--ring)');
    expect(calendarLiveSource).toContain('timezone:');
  });
});

describe('daily utilities: saved sources and source records', () => {
  it('adds attribution labels, quote landmarks, alert errors and manual-copy focus', () => {
    expect(sourcesSource).toContain('className="workspace-source-attribution"');
    expect(sourcesSource).toContain('className="workspace-source-official"');
    expect(sourcesSource).toContain('export function ErrorBoundary');
    expect(recordsSource).toContain('excerptLabel');
    expect(recordsSource).toContain('attributionLabel');
    expect(recordsSource).toContain('<figure className="workspace-record-quote">');
    expect(recordsSource).toContain('<figcaption className="workspace-record-label">{t.excerptLabel}</figcaption>');
    expect(recordsSource).toContain('<span className="workspace-record-label">{t.attributionLabel}:</span>');
    expect(recordsSource).toContain("role={alert ? 'alert' : 'status'}");
    expect(recordsSource).toContain('<p className="workspace-record-status" role="alert">');
    expect(recordsSource).toContain("role={copied ? 'status' : 'alert'}");
    expect(recordsSource).toContain('fallbackRef.current?.focus()');
    expect(recordsSource).toContain('fallbackRef.current?.select()');
    expect(sourcesSource).toContain('workspace-source-library');
    expect(sourcesSource.indexOf('<WorkspaceSourceRecordsLookup')).toBeLessThan(sourcesSource.indexOf('id="workspace-library"'));
  });

  it('keeps source rows scroll-safe with 44px targets and focus outlines', () => {
    expect(rule(sourceRecordsCss, '.workspace-source-official')).toContain('min-block-size: 2.75rem');
    expect(sourceRecordsCss).toContain('.workspace-source-library .workspace-source-row');
    expect(sourceRecordsCss).toContain('overflow-wrap: anywhere');
    expect(sourceRecordsCss).toContain('.workspace-source-library a:focus-visible');
    expect(sourceRecordsCss).toContain('.workspace-record-quote');
    expect(sourceRecordsCss).toContain('outline: 2px solid var(--ring)');
    expect(sourceRecordsCss).toContain('max-inline-size: 100%');
    expect(sourceRecordsCss).toContain('.workspace-source-lookup-disclosure > summary');
    expect(rule(sourceRecordsCss, '.workspace-source-actions > a:not([data-slot=\'button\'])')).toContain('min-block-size: 2.75rem');
    expect(sourcesSource).toContain('<details className="workspace-source-lookup-disclosure">');
    expect(recordsSource).not.toContain('copyFallbackHint');
  });
});

describe('daily utilities: live, transcript, marks, clips and public ParlVu', () => {
  it('labels public session status honestly and wraps the public surface', () => {
    expect(publicSource).toContain('import { displayStatus } from \'../calendar-live\';');
    expect(publicSource).toContain('<dt>{t.statusLabel}</dt><dd>{t.status[displayStatus(session)]}</dd>');
    expect(publicSource).not.toContain('<dt>{t.player}</dt><dd>{t.status[');
    expect(publicSource).toContain('parlvu-public-surface');
    expect(parlvuCss).toContain('.parlvu-public-surface');
    expect(parlvuCss).toContain('.parlvu-public-surface .workspace-surface-header h1');
  });

  it('uses conditional live regions and error alerts in marks and clips', () => {
    expect(marksPanelSource).toContain("role={save.status === 'idle' ? undefined : 'status'}");
    expect(marksPanelSource).toContain("aria-live={save.status === 'idle' ? undefined : 'polite'}");
    expect(marksPanelSource).toContain('{draft !== null && <p className="parlvu-mark-status" role="status" aria-live="polite"');
    expect(marksPanelSource).not.toContain(">{draft === null ? '' :");
    expect(clipsSource).toContain("{state !== 'idle' && <p className=\"policy-clip-copy-status\" role={state === 'manual' ? 'alert' : 'status'}>");
    expect(clipsSource).toContain('clip.officialRecordUrl');
    expect(clipsSource).toContain('cite.openOfficialRecord');
    expect(clipsSource).toContain('cite.excerptNote');
    expect(clipsSource).toContain('role="alert"');
    expect(clipsSource).not.toMatch(/role="status"[^>]*>\s*<\/p>/u);
    expect(transcriptSource).toContain('className="parlvu-earlier-error" role="alert"');
    expect(transcriptSource).toContain('role="log" aria-live={announcementLive(announce)}');
  });

  it('raises small transcript/clip touch targets to 44px and keeps 320px wrapping', () => {
    const languageOption = rule(parlvuCss, '.parlvu-language-option');
    expect(languageOption).toContain('min-height: 2.75rem');
    const skip = rule(parlvuCss, '.parlvu-skip');
    expect(skip).toContain('min-block-size: 2.75rem');
    expect(parlvuCss).toContain('.parlvu-skip:focus-visible');
    expect(parlvuCss).toContain('.parlvu-downloads a:focus-visible');
    expect(parlvuCss).toContain('@media (max-width: 22rem)');
    expect(parlvuCss).toContain('overflow-wrap: anywhere');
    expect(parlvuCss).toContain('.policy-clip-excerpt-note');
    expect(parlvuCss).toContain('min-block-size: 2.75rem');
    expect(liveCss).toContain('.workspace-live-loading');
    expect(liveCss).toContain('overflow-wrap: anywhere');
  });

  it('links an empty followed-provisions view to saved evidence and uses alerts for failures', () => {
    expect(policyWatchSource).toContain('role={alert ? \'alert\' : \'status\'}');
    expect(policyWatchSource).toContain('aria-busy={busy || undefined}');
    expect(policyWatchSource).toContain('#policy-evidence-title');
    expect(policyWatchSource).toContain('openEvidence');
    expect(policyWatchSource).toContain('export function ErrorBoundary');
    expect(policyWatchSource).not.toMatch(/all[- ]clear|opt[- ]in|subscribe/iu);
    expect(policyWatchSource).toContain('<details className="watch-check-details">');
    expect(policyWatchSource).not.toContain('watch-card');
    expect(policyWatchSource.match(/\{t\.coverage\}/g) ?? []).toHaveLength(1);
  });
});
