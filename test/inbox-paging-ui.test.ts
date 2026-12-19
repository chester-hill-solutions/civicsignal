import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceInbox, WorkspaceInboxFile, WorkspaceInboxItem } from '../src/web/workspace-inbox.server';
import { encodeWorkspaceInboxCursor, parseInboxCursorToken, validateInboxCursor,
  type WorkspaceInboxCursor } from '../src/web/workspace-inbox-cursor';

type PageCopy = {
  pageSummary: (shown: number, total: number) => string;
  pageSummaryLater: (shown: number, total: number) => string;
  paginationLabel: string;
  nextPage: string;
  newestUnread: string;
  cursorEmpty: string;
  invalidCursor: string;
  pageLoaded: (count: number) => string;
  filesNotOnPage: (count: number) => string;
  fileCountUnavailable: string;
  filesPreviewBound: (shown: number, total: number) => string;
  coveragePreviewBound: (shown: number, total: number, truncated: boolean) => string;
  unreadEmpty: string;
};

type UnreadInboxProps = {
  inbox: WorkspaceInbox;
  workspaceId: string;
  language: 'en' | 'fr';
  canWrite: boolean;
  assignableMembers: [];
  inboxAfter: string | null;
  inboxCursorInvalid: boolean;
};

type HomeModule = {
  UnreadInbox: (props: UnreadInboxProps) => ReactElement;
  inboxPageHref: (location: { pathname: string; search: string }, after?: string | null) => string;
  copy: Record<'en' | 'fr', PageCopy>;
};

const home = await vi.importActual('../services/home/app/routes/workspace-home.tsx') as HomeModule;
const homeSource = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');
const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');
const cursorSource = readFileSync(new URL('../src/web/workspace-inbox-cursor.ts', import.meta.url), 'utf8');

function between(start: string, end: string): string {
  const from = homeSource.indexOf(start);
  const to = homeSource.indexOf(end, from + start.length);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return homeSource.slice(from + start.length, to);
}

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function block(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(escaped + '\\s*\\{([^}]*)\\}', 'u').exec(css);
  return match?.[1] ?? '';
}

const workspaceId = 'team';
const fileCoverage: WorkspaceInboxFile['coverage'] = {
  state: 'success', lanes: [], configuredLanguages: ['en'], missingLanguages: [], lastSuccessAt: '2026-12-15T12:00:00Z',
};
const fileA: WorkspaceInboxFile = {
  id: 'file-a', title: 'Fiscal measures', unreadCount: 2, latestEventAt: '2026-12-16T12:00:00Z', coverage: fileCoverage,
};
const fileB: WorkspaceInboxFile = {
  id: 'file-b', title: 'Housing policy', unreadCount: 1, latestEventAt: '2026-12-15T12:00:00Z', coverage: fileCoverage,
};

function inboxItem(fields: Pick<WorkspaceInboxItem, 'eventId' | 'position' | 'fileId' | 'fileTitle'> & Partial<WorkspaceInboxItem>): WorkspaceInboxItem {
  return {
    source: 'gazette', language: 'en', eventKind: 'added', sourceDate: { value: '2026-12-10', precision: 'day' },
    firstObservedAt: '2026-12-16T10:00:00Z', readState: 'unread', workflow: null, ...fields,
  };
}

const itemA2 = inboxItem({ eventId: 'evt-a2', position: 2, fileId: 'file-a', fileTitle: 'Fiscal measures', firstObservedAt: '2026-12-16T12:00:00Z' });
const itemA1 = inboxItem({ eventId: 'evt-a1', position: 1, fileId: 'file-a', fileTitle: 'Fiscal measures', firstObservedAt: '2026-12-16T10:00:00Z' });
const itemB1 = inboxItem({ eventId: 'evt-b1', position: 1, fileId: 'file-b', fileTitle: 'Housing policy', firstObservedAt: '2026-12-15T10:00:00Z' });

const nextCursor: WorkspaceInboxCursor = {
  workspaceId, firstObservedAt: itemA1.firstObservedAt, position: itemA1.position, fileId: itemA1.fileId, eventId: itemA1.eventId,
};
const finalCursor: WorkspaceInboxCursor = {
  workspaceId, firstObservedAt: itemB1.firstObservedAt, position: itemB1.position, fileId: itemB1.fileId, eventId: itemB1.eventId,
};
const NEXT_TOKEN = encodeWorkspaceInboxCursor(nextCursor);
const FINAL_TOKEN = encodeWorkspaceInboxCursor(finalCursor);

function makeInbox(overrides: Partial<WorkspaceInbox> = {}): WorkspaceInbox {
  return {
    files: [fileA, fileB], fileCount: 2, unreadTotal: 3, unreadFileCount: 2,
    items: [itemA2, itemA1], limit: 20, truncated: true, nextCursor,
    filesTruncated: false, coverageTruncated: false,
    assignmentsAvailable: true, workflowAvailable: true, reviewAvailable: true,
    ...overrides,
  };
}

async function renderInbox(inbox: WorkspaceInbox, options: {
  language?: 'en' | 'fr'; inboxAfter?: string | null; inboxCursorInvalid?: boolean;
  locationAfter?: string | null; extraSearch?: Record<string, string>; canWrite?: boolean;
} = {}) {
  const language = options.language ?? 'en';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(options.extraSearch ?? {})) search.set(key, value);
  const locationAfter = options.locationAfter !== undefined ? options.locationAfter : options.inboxAfter ?? null;
  if (locationAfter !== null) search.set('after', locationAfter);
  if (language === 'fr' && !search.has('lang')) search.set('lang', 'fr');
  const path = `/workspaces/${workspaceId}`;
  const query = search.toString();
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(home.UnreadInbox, {
      inbox, workspaceId, language, canWrite: options.canWrite ?? false, assignableMembers: [],
      inboxAfter: options.inboxAfter ?? null, inboxCursorInvalid: options.inboxCursorInvalid ?? false,
    }),
  }]);
  const context = await handler.query(new Request('https://civicsignal.test' + path + (query ? '?' + query : '')));
  if (context instanceof Response) throw new Error('Expected a static inbox route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  })).replaceAll('&amp;', '&');
}

describe('inbox paging URL helper and loader contract', () => {
  it('sets and removes after while preserving unrelated search parameters', () => {
    expect(home.inboxPageHref({ pathname: '/workspaces/team', search: '' }, 'new-token')).toBe('/workspaces/team?after=new-token');
    expect(home.inboxPageHref({ pathname: '/workspaces/team', search: '?lang=fr&after=old&view=compact' }, 'new-token'))
      .toBe('/workspaces/team?lang=fr&after=new-token&view=compact');
    expect(home.inboxPageHref({ pathname: '/workspaces/team', search: '?lang=fr&after=old&view=compact' }, null))
      .toBe('/workspaces/team?lang=fr&view=compact');
    expect(home.inboxPageHref({ pathname: '/workspaces/team', search: '?lang=fr' }, null)).toBe('/workspaces/team?lang=fr');
  });

  it('reads after, parses the cursor, streams the selected page and keeps digest preview unchanged', () => {
    const loader = between('export async function loader', 'export async function action');
    expect(loader).toContain("const afterToken = url.searchParams.get('after');");
    expect(loader).toContain('parseWorkspaceInboxCursor(afterToken, actor.workspaceId)');
    expect(loader).toContain('const inbox = cursor ? readWorkspaceInbox(database, actor, { cursor }) : readWorkspaceInbox(database, actor);');
    expect(loader).not.toMatch(/await\s+readWorkspaceInbox\(database, actor, \{ cursor \}\)/u);
    expect(loader).toContain('inbox.catch(() => undefined);');
    expect(loader).toContain('inbox, assignableMembers, inboxAfter, inboxCursorInvalid,');
    expect(loader.indexOf("url.searchParams.get('digest')")).toBeLessThan(loader.indexOf("url.searchParams.get('after')"));
    expect(loader).toContain('readWorkspaceInbox(database, actor, { includeDigestPreview: true })');
  });

  it('keeps the cursor codec pure and imports encoding from the client-safe module', () => {
    expect(cursorSource).not.toMatch(/^\s*import\s/mu);
    expect(cursorSource).not.toMatch(/RequestInputError|D1Database|\.server['"]|admin\/settings/u);
    expect(homeSource).toMatch(/import \{[^}]*\bencodeWorkspaceInboxCursor\b[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/src\/web\/workspace-inbox-cursor';/u);
    expect(homeSource).not.toMatch(/import\s*\{[^}]*\bencodeWorkspaceInboxCursor\b[^}]*\}\s*from\s*'[^']*workspace-inbox\.server'/u);
    const cursor = { workspaceId, firstObservedAt: itemA1.firstObservedAt, position: 1, fileId: itemA1.fileId, eventId: itemA1.eventId };
    const token = encodeWorkspaceInboxCursor(cursor);
    expect(parseInboxCursorToken(token, workspaceId)).toEqual(cursor);
    expect(parseInboxCursorToken(token, 'other-workspace')).toBeNull();
    expect(parseInboxCursorToken(token + 'x', workspaceId)).toBeNull();
    expect(parseInboxCursorToken('not-a-token', workspaceId)).toBeNull();
    expect(parseInboxCursorToken('a'.repeat(2049), workspaceId)).toBeNull();
    expect(validateInboxCursor(cursor, workspaceId)).toEqual(cursor);
    expect(validateInboxCursor({ ...cursor, workspaceId: 'other' }, workspaceId)).toBeNull();
    expect(validateInboxCursor({ ...cursor, position: 0 }, workspaceId)).toBeNull();
    expect(validateInboxCursor(null, workspaceId)).toBeNull();
  });

  it('falls back to the first page on an invalid cursor without echoing the raw token', () => {
    const loader = between('export async function loader', 'export async function action');
    const cursorBlock = loader.slice(loader.indexOf('const afterToken'), loader.indexOf('// The detailed inbox streams'));
    expect(cursorBlock).toMatch(/try \{\s*cursor = parseWorkspaceInboxCursor\(afterToken, actor\.workspaceId\);\s*inboxAfter = afterToken;\s*\} catch \{\s*inboxCursorInvalid = true;\s*\}/u);
    expect(cursorBlock.slice(cursorBlock.indexOf('catch {')).includes('afterToken')).toBe(false);
    expect(loader).not.toContain('throw new Response(null, { status: 400');
    expect(loader).toContain('inboxAfter, inboxCursorInvalid,');
  });
});

describe('paged unread inbox rendering and states', () => {
  it('renders exact totals, a page-aware summary, grouped current-page items and Next page on the first page', async () => {
    const html = await renderInbox(makeInbox(), { extraSearch: { view: 'compact' } });
    expect(html).toContain('3 unread changes across 2 files');
    expect(html).toContain('Showing 2 of 3 unread changes.');
    expect(html).toContain('<nav class="workspace-home-inbox-pager" aria-label="Unread inbox pages">');
    expect(html).toContain(`href="/workspaces/team?view=compact&after=${NEXT_TOKEN}"`);
    expect(html).toContain('rel="next"');
    expect(html).toContain('>Next page</a>');
    expect(html).not.toContain('>Newest unread</a>');
    expect(html).toContain('Fiscal measures');
    expect(html).not.toContain('Housing policy');
    expect(html).toContain('1 unread file is not shown on this page.');
    expect(html).not.toContain('aria-busy');
    expect(html).not.toContain('Page loaded:');
    expect(html).not.toContain('M05');
    expect(html).not.toContain('until durable inbox paging');
    expect(html).not.toContain('outside the bounded preview');
  });

  it('renders a later page with Next page and Newest unread while preserving other query parameters', async () => {
    const html = await renderInbox(makeInbox({ items: [itemB1], nextCursor: finalCursor }), {
      inboxAfter: NEXT_TOKEN, extraSearch: { view: 'compact' },
    });
    expect(html).toContain('Showing 1 unread change on this page · 3 unread changes in total.');
    expect(html).toContain(`href="/workspaces/team?view=compact&after=${FINAL_TOKEN}"`);
    expect(html).toContain('>Next page</a>');
    expect(html).toContain('href="/workspaces/team?view=compact"');
    expect(html).toContain('>Newest unread</a>');
    expect(html).toContain('1 unread file is not shown on this page.');
    expect(html).toContain('Housing policy');
    expect(html).not.toContain('Fiscal measures');
  });

  it('offers Newest unread without Next page on the final cursor page', async () => {
    const html = await renderInbox(makeInbox({ items: [itemB1], nextCursor: null, truncated: false }), {
      inboxAfter: NEXT_TOKEN,
    });
    expect(html).toContain('href="/workspaces/team"');
    expect(html).toContain('>Newest unread</a>');
    expect(html).not.toContain('>Next page</a>');
    expect(html).not.toContain('rel="next"');
  });

  it('uses a page-specific empty state on a cursor page and keeps the no-all-clear boundary for a true zero first page', async () => {
    const emptyPage = makeInbox({ items: [], nextCursor: null, truncated: false });
    const en = await renderInbox(emptyPage, { inboxAfter: FINAL_TOKEN });
    expect(en).toContain('This page has no remaining unread changes. Some unread changes may be on earlier pages.');
    expect(en).toContain('href="/workspaces/team"');
    expect(en).toContain('>Newest unread</a>');
    expect(en).not.toContain('does not mean nothing changed at a source');
    expect(en).not.toContain('>Next page</a>');

    const fr = await renderInbox(emptyPage, { language: 'fr', inboxAfter: FINAL_TOKEN });
    expect(fr).toContain('Cette page ne contient plus de changements non lus. Des changements non lus peuvent se trouver sur des pages précédentes.');
    expect(fr).toContain('href="/workspaces/team?lang=fr"');
    expect(fr).toContain('>Non lus les plus récents</a>');
    expect(fr).not.toContain('Cela ne signifie pas que rien n’a changé');

    const trueEmpty = await renderInbox(makeInbox({
      files: [], fileCount: 0, unreadTotal: 0, unreadFileCount: 0, items: [], nextCursor: null, truncated: false,
    }));
    expect(trueEmpty).toContain('No unread changes in stored observations. This does not mean nothing changed at a source');
    expect(trueEmpty).not.toContain('This page has no remaining unread changes.');
    expect(trueEmpty).not.toContain('workspace-home-inbox-pager');
  });

  it('renders a conditional invalid-cursor alert with a clean first-page link and no raw token', async () => {
    const en = await renderInbox(makeInbox(), {
      inboxCursorInvalid: true, inboxAfter: null, locationAfter: 'bad-token-value',
      extraSearch: { foo: 'bar' }, canWrite: true,
    });
    expect(en).toContain('class="workspace-home-inbox-alert" role="alert"');
    expect(en).toContain('This inbox page link is not valid. Showing the newest unread changes.');
    expect(en).toContain('href="/workspaces/team?foo=bar"');
    expect(en).toContain('>Newest unread</a>');
    expect(en).not.toContain('bad-token-value');
    expect(en).toContain('Showing 2 of 3 unread changes.');
    expect(en).toContain('Fiscal measures');

    const fr = await renderInbox(makeInbox(), {
      language: 'fr', inboxCursorInvalid: true, inboxAfter: null, locationAfter: 'bad-token-value',
      extraSearch: { lang: 'fr', foo: 'bar' },
    });
    expect(fr).toContain('Ce lien de page de la boîte de réception n’est pas valide. Affichage des changements non lus les plus récents.');
    expect(fr).toContain('href="/workspaces/team?lang=fr&foo=bar"');
    expect(fr).toContain('>Non lus les plus récents</a>');
    expect(fr).not.toContain('bad-token-value');
  });

  it('keeps honest file context for an item beyond the bounded file list without preview wording', async () => {
    const beyond = makeInbox({
      files: [{ ...fileA, unreadCount: 0 }], fileCount: 3, filesTruncated: true, unreadTotal: 1, unreadFileCount: 1,
      items: [inboxItem({ eventId: 'evt-z', position: 9, fileId: 'file-z', fileTitle: 'Beyond bounded list' })],
      nextCursor: null, truncated: false,
    });
    const html = await renderInbox(beyond, { inboxAfter: FINAL_TOKEN });
    expect(html).toContain('This file has unread changes; its total is outside the bounded file list.');
    expect(html).not.toContain('outside the bounded preview');
    expect(html).toContain('Beyond bounded list');
    expect(html).toContain('Showing 1 of 3 readable files. Unread totals above cover all readable files; this file list is bounded.');
    expect(html).not.toContain('Fiscal measures');
  });

  it('keeps workflow controls, destination search and shared-assignment copy on a cursor page', async () => {
    const html = await renderInbox(makeInbox({ items: [itemB1], nextCursor: finalCursor }), {
      inboxAfter: NEXT_TOKEN, extraSearch: { view: 'compact' }, canWrite: true,
    });
    expect(html).toContain('class="policy-workflow"');
    expect(html).toContain('Shared assignment, backup, due date and resolution are available on each item below.');
    expect(html).toContain(`action="/workspaces/team?view=compact&after=${NEXT_TOKEN}"`);
    expect(html).not.toContain('role="status"');
  });
});

describe('paging navigation, focus, copy parity and CSS contract', () => {
  it('keeps EN and FR paging copy in parity with exact totals and no retired M05 or all-clear claims', () => {
    expect(copyShape(home.copy.fr)).toEqual(copyShape(home.copy.en));
    expect(home.copy.en.pageSummary(2, 3)).toBe('Showing 2 of 3 unread changes.');
    expect(home.copy.fr.pageSummary(2, 3)).toBe('Affichage de 2 sur 3 changements non lus.');
    expect(home.copy.en.pageSummaryLater(2, 3)).toBe('Showing 2 unread changes on this page · 3 unread changes in total.');
    expect(home.copy.fr.pageSummaryLater(2, 3)).toBe('Affichage de 2 changements non lus sur cette page · 3 changements non lus au total.');
    expect(home.copy.en.pageLoaded(2)).toBe('Page loaded: 2 unread changes.');
    expect(home.copy.fr.pageLoaded(2)).toBe('Page chargée : 2 changements non lus.');
    expect(home.copy.en.filesNotOnPage(1)).toBe('1 unread file is not shown on this page.');
    expect(home.copy.fr.filesNotOnPage(2)).toContain('2 dossiers comportant des changements non lus');
    const copySource = homeSource.slice(homeSource.indexOf('const copy = {'), homeSource.indexOf('\ntype Language'));
    expect(copySource).not.toMatch(/M05|pagination durable de la boîte de réception/iu);
    expect(copySource).not.toMatch(/\bpreviewBound\s*:|fileOutsidePreview/u);
    expect(copySource).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard|hosted|legal deadline/iu);
    expect(homeSource).not.toContain('t.previewBound(');
    expect(homeSource).not.toContain('fileOutsidePreview');
  });

  it('sets aria-busy only for in-flight after navigation and mounts conditional busy/status announcements', () => {
    const inbox = between('export function UnreadInbox(', 'function laneLine(');
    expect(inbox).toContain('useContext(UNSAFE_DataRouterNavigationContext)?.navigation');
    expect(inbox).toContain("new URLSearchParams(navigation.location.search).get('after') !== currentAfter");
    expect(inbox).toContain('aria-busy={inboxPageLoading || undefined}');
    expect(inbox).toContain('const headingRef = useRef<HTMLHeadingElement>(null);');
    expect(inbox).toContain('const previousAfter = useRef(inboxAfter);');
    expect(inbox).toContain('if (previousAfter.current === inboxAfter) return;');
    expect(inbox).toContain('headingRef.current?.focus()');
    expect(inbox).toContain('requestAnimationFrame');
    expect(inbox).toContain('<h2 id="home-unread" className="workspace-home-inbox-heading" ref={headingRef} tabIndex={-1}>{t.unread}</h2>');
    expect(inbox).toContain("{pageAnnouncement && <p key={pageAnnouncement.page ?? 'newest'} className=\"sr-only\" role=\"status\">{t.pageLoaded(pageAnnouncement.count)}</p>}");
    expect(inbox).not.toMatch(/role="status"[^>]*>\s*<\/p>/u);
    expect(inbox).not.toContain('aria-busy="true"');
  });

  it('preserves digest, coverage, onboarding and action redirect behavior beside paging', () => {
    const page = between('export default function WorkspaceHome', 'export function ErrorBoundary');
    expect(page).toContain('<InboxStrip');
    expect(page).toContain('<UnreadInbox');
    expect(page).toContain('<CoverageGaps');
    expect(page).toContain('<WorkspaceDigestLink');
    expect(page).toContain('truncated: overview.inbox.filesTruncated || overview.inbox.coverageTruncated');
    expect(page).toContain('inboxAfter={loaderData.inboxAfter} inboxCursorInvalid={loaderData.inboxCursorInvalid}');
    expect(homeSource).toContain('t.coveragePreviewBound(inbox.files.length, inbox.fileCount, inbox.coverageTruncated)');
    const action = between('export async function action', 'export function headers');
    expect(action).toContain('redirect(url.pathname + url.search, { headers })');
  });

  it('styles pager, alert, focus and 320px touch targets inside workspace-home.css', () => {
    const pager = block(homeCss, '.workspace-home-inbox-pager');
    expect(pager).toContain('display: flex');
    expect(pager).toContain('flex-wrap: wrap');
    expect(pager).toContain('gap:');
    const pagerLink = block(homeCss, '.workspace-home-inbox-pager a');
    expect(pagerLink).toContain('min-block-size: 2.75rem');
    expect(pagerLink).toContain('min-inline-size: 2.75rem');
    expect(pagerLink).toContain('max-inline-size: 100%');
    expect(block(homeCss, '.workspace-home-inbox-alert')).toContain('overflow-wrap: anywhere');
    expect(block(homeCss, '.workspace-home-inbox-alert a')).toContain('min-block-size: 2.75rem');
    expect(block(homeCss, '.workspace-home-inbox-section-head > a')).toContain('min-block-size: 2.75rem');
    expect(homeCss).toContain('.workspace-home-inbox-heading:focus');
    expect(homeCss).toContain('.workspace-home-inbox-pager a:focus-visible');
    expect(homeCss).toContain('.workspace-home-inbox-alert a:focus-visible');
    expect(homeCss).toContain('outline: 2px solid var(--ring)');
    expect(homeCss).toContain('@media (width <= 22rem)');
    expect(homeCss).toContain('.workspace-home-inbox-pager a { flex: 1 1 100%; }');
  });
});
