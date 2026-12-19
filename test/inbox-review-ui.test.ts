import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, RouterContextProvider, StaticRouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestInputError } from '../src/http';
import { WorkspaceAccessError } from '../src/web/workspace-access.server';
import type { WorkspaceInbox, WorkspaceInboxFile, WorkspaceInboxItem } from '../src/web/workspace-inbox.server';
import { appEnv } from '../services/home/app/env.server';
import { workspaceGateContext, type WorkspaceGate } from '../services/home/app/middleware.server';

const mocks = vi.hoisted(() => ({ review: vi.fn(), undo: vi.fn() }));

vi.mock('../src/web/workspace-inbox.server', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/web/workspace-inbox.server')>();
  return {
    ...actual,
    reviewWorkspaceInboxShown: mocks.review,
    undoWorkspaceInboxReview: mocks.undo,
  };
});

type ReviewCopy = {
  reviewGroupLabel: string;
  reviewShownLabel: (count: number) => string;
  reviewPending: string;
  reviewOnlyShown: (count: number) => string;
  reviewUnavailable: string;
  reviewSuccess: (newlyRead: number, alreadyRead: number) => string;
  reviewError: string;
  reviewErrorUnavailable: string;
  reviewUndoLabel: string;
  reviewUndoAria: string;
  reviewUndoing: string;
  reviewUndone: (restoredCount: number) => string;
  reviewUndoAlready: string;
  reviewUndoNotFound: string;
  reviewUndoInvalid: string;
  reviewUndoUnavailable: string;
};

type UnreadInboxProps = {
  inbox: WorkspaceInbox; workspaceId: string; language: 'en' | 'fr'; canWrite: boolean;
  assignableMembers: []; inboxAfter: string | null; inboxCursorInvalid: boolean;
};

type HomeModule = {
  UnreadInbox: (props: UnreadInboxProps) => ReactElement;
  action: (args: { context: RouterContextProvider; request: Request; url: URL; params: { workspaceId: string } }) => Promise<unknown>;
  copy: Record<'en' | 'fr', ReviewCopy>;
};

const home = await vi.importActual('../services/home/app/routes/workspace-home.tsx') as HomeModule;
const homeSource = readFileSync(new URL('../services/home/app/routes/workspace-home.tsx', import.meta.url), 'utf8');
const homeCss = readFileSync(new URL('../services/home/app/workspace-home.css', import.meta.url), 'utf8');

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

function makeInbox(overrides: Partial<WorkspaceInbox> = {}): WorkspaceInbox {
  return {
    files: [fileA, fileB], fileCount: 2, unreadTotal: 3, unreadFileCount: 2,
    items: [itemA2, itemA1], limit: 20, truncated: true, nextCursor: null,
    filesTruncated: false, coverageTruncated: false,
    assignmentsAvailable: true, workflowAvailable: true, reviewAvailable: true,
    ...overrides,
  };
}

function between(start: string, end: string): string {
  const from = homeSource.indexOf(start);
  const to = homeSource.indexOf(end, from + start.length);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return homeSource.slice(from + start.length, to);
}

function block(css: string, selector: string) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  const match = new RegExp(escaped + '\\s*\\{([^}]*)\\}', 'u').exec(css);
  return match?.[1] ?? '';
}

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

async function renderInbox(inbox: WorkspaceInbox, options: {
  language?: 'en' | 'fr'; inboxAfter?: string | null; inboxCursorInvalid?: boolean;
  extraSearch?: Record<string, string>;
} = {}) {
  const language = options.language ?? 'en';
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(options.extraSearch ?? {})) search.set(key, value);
  if (options.inboxAfter) search.set('after', options.inboxAfter);
  if (language === 'fr' && !search.has('lang')) search.set('lang', 'fr');
  const path = `/workspaces/${workspaceId}`;
  const query = search.toString();
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(home.UnreadInbox, {
      inbox, workspaceId, language, canWrite: false, assignableMembers: [],
      inboxAfter: options.inboxAfter ?? null, inboxCursorInvalid: options.inboxCursorInvalid ?? false,
    }),
  }]);
  const context = await handler.query(new Request('https://civicsignal.test' + path + (query ? '?' + query : '')));
  if (context instanceof Response) throw new Error('Expected a static inbox route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  })).replaceAll('&amp;', '&');
}

function form(pairs: Array<[string, string]>) {
  const result = new FormData();
  for (const [key, value] of pairs) result.append(key, value);
  return result;
}

function reviewForm(items: WorkspaceInboxItem[] = [itemA2, itemA1], extra: Array<[string, string]> = []) {
  const pairs: Array<[string, string]> = [['intent', 'review-shown']];
  for (const item of items) {
    pairs.push(['fileId', item.fileId], ['position', String(item.position)], ['eventId', item.eventId]);
  }
  pairs.push(...extra);
  return form(pairs);
}

const database = {} as D1Database;

function actionArgs(targetForm: FormData | null, options: {
  method?: string; userId?: string; workspaceId?: string;
} = {}) {
  const targetWorkspaceId = options.workspaceId ?? workspaceId;
  const url = new URL(`https://civicsignal.test/workspaces/${targetWorkspaceId}?view=compact&after=cursor-token`);
  const request = new Request(url, {
    method: options.method ?? (targetForm ? 'POST' : 'GET'),
    body: targetForm ?? undefined,
  });
  const headers = new Headers({ 'Cache-Control': 'private, no-store' });
  const context = new RouterContextProvider();
  const gate = {
    workspaceId: targetWorkspaceId, workspaceName: 'Team', userId: options.userId ?? 'user-1',
    role: 'member', canWritePolicy: false, canManageMembers: false, plan: 'enterprise',
    headers, database,
  } as unknown as WorkspaceGate;
  context.set(workspaceGateContext, gate);
  context.set(appEnv, { APP_AUTH_DB: database } as never);
  return { context, request, url, params: { workspaceId: targetWorkspaceId } };
}

function payload<T>(result: unknown): T {
  if (!result || typeof result !== 'object' || !('data' in result)) throw new Error('Expected a React Router data response');
  return (result as { data: T }).data;
}

function resultStatus(result: unknown) {
  const init = (result as { init?: { status?: number } } | null)?.init;
  return typeof init?.status === 'number' ? init.status : 200;
}

function resultHeaders(result: unknown) {
  return new Headers((result as { init?: { headers?: HeadersInit } } | null)?.init?.headers);
}

async function rejectionResponse(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  throw new Error('Expected the route to throw a Response');
}

const reviewSuccess = {
  state: 'success' as const, reviewId: 'review-123', capturedAt: '2026-12-18T12:00:00.000Z',
  shownCount: 2, newlyReadCount: 2, alreadyReadCount: 0,
};

describe('workspace home inbox shown-set review action contract', () => {
  beforeEach(() => {
    mocks.review.mockReset();
    mocks.undo.mockReset();
  });

  it('parses the exact repeated shown items, ignores client-only fields and returns the server result with gate headers', async () => {
    mocks.review.mockResolvedValue(reviewSuccess);
    const request = reviewForm([itemA2, itemA1], [
      ['now', '1999-01-01T00:00:00.000Z'], ['capturedAt', '1999-01-01T00:00:00.000Z'],
      ['reviewId', 'client-forged-review'], ['workspaceId', 'other-team'], ['readState', 'read'],
    ]);
    const result = await home.action(actionArgs(request));
    expect(resultStatus(result)).toBe(200);
    expect(payload(result)).toEqual(reviewSuccess);
    expect(resultHeaders(result).get('Cache-Control')).toBe('private, no-store');
    expect(mocks.review).toHaveBeenCalledTimes(1);
    const call = mocks.review.mock.calls[0];
    expect(call).toHaveLength(3);
    expect(call[0]).toBe(database);
    expect(call[1]).toEqual({ workspaceId, userId: 'user-1' });
    expect(call[2]).toEqual({ items: [
      { fileId: 'file-a', position: 2, eventId: 'evt-a2' },
      { fileId: 'file-a', position: 1, eventId: 'evt-a1' },
    ] });
  });

  it('maps review-shown results and failures to bounded statuses without leaking details', async () => {
    mocks.review.mockResolvedValueOnce({ state: 'invalid' });
    const invalid = await home.action(actionArgs(reviewForm()));
    expect(resultStatus(invalid)).toBe(400);
    expect(payload(invalid)).toEqual({ state: 'invalid' });

    mocks.review.mockResolvedValueOnce({ state: 'unavailable' });
    const unavailable = await home.action(actionArgs(reviewForm()));
    expect(resultStatus(unavailable)).toBe(503);
    expect(payload(unavailable)).toEqual({ state: 'unavailable' });

    mocks.review.mockRejectedValueOnce(new RequestInputError('Bad form'));
    const requestInput = await home.action(actionArgs(reviewForm()));
    expect(resultStatus(requestInput)).toBe(400);
    expect(payload(requestInput)).toEqual({ state: 'invalid' });

    mocks.review.mockRejectedValueOnce(new WorkspaceAccessError('not-found'));
    const denied = await rejectionResponse(home.action(actionArgs(reviewForm(), { userId: 'outsider' })));
    expect(denied.status).toBe(404);
    expect(denied.headers.get('Cache-Control')).toBe('private, no-store');

    mocks.review.mockRejectedValueOnce(new Error('database unavailable: secret tenant detail'));
    const failure = await home.action(actionArgs(reviewForm()));
    expect(resultStatus(failure)).toBe(503);
    expect(payload(failure)).toEqual({ state: 'unavailable' });
    expect(JSON.stringify(failure)).not.toContain('secret tenant detail');
  });

  it('rejects malformed shown-set submissions before calling the server', async () => {
    const malformed: FormData[] = [
      form([['intent', 'review-shown']]),
      form([['intent', 'review-shown'], ['fileId', 'file-a'], ['position', '1']]),
      form([['intent', 'review-shown'], ['fileId', 'file-a'], ['fileId', 'file-b'], ['position', '1'], ['eventId', 'evt-a1']]),
      form([['intent', 'review-shown'], ['fileId', 'file-a'], ['position', '0'], ['eventId', 'evt-a1']]),
      form([['intent', 'review-shown'], ['fileId', 'file-a'], ['position', '1.5'], ['eventId', 'evt-a1']]),
      form([['intent', 'review-shown'], ['fileId', 'file-a'], ['position', 'one'], ['eventId', 'evt-a1']]),
      form(Array.from({ length: 51 }, (_, i) => [
        ['intent', 'review-shown'], ['fileId', `file-${i}`], ['position', '1'], ['eventId', `evt-${i}`],
      ]).flat() as Array<[string, string]>),
    ];
    for (const request of malformed) {
      const result = await home.action(actionArgs(request));
      expect(resultStatus(result)).toBe(400);
      expect(payload(result)).toEqual({ state: 'invalid' });
    }
    expect(mocks.review).not.toHaveBeenCalled();
  });

  it('passes the single undo reviewId and maps undone, already-undone, not-found, invalid and unavailable states', async () => {
    const undone = { state: 'undone', reviewId: 'review-123', undoneAt: '2026-12-18T12:05:00.000Z', restoredCount: 2 };
    mocks.undo.mockResolvedValueOnce(undone);
    const undoForm = form([['intent', 'undo-review'], ['reviewId', 'review-123'], ['now', '1999-01-01T00:00:00.000Z']]);
    const result = await home.action(actionArgs(undoForm));
    expect(resultStatus(result)).toBe(200);
    expect(payload(result)).toEqual(undone);
    expect(resultHeaders(result).get('Cache-Control')).toBe('private, no-store');
    expect(mocks.undo).toHaveBeenCalledTimes(1);
    expect(mocks.undo.mock.calls[0]).toHaveLength(3);
    expect(mocks.undo.mock.calls[0][0]).toBe(database);
    expect(mocks.undo.mock.calls[0][1]).toEqual({ workspaceId, userId: 'user-1' });
    expect(mocks.undo.mock.calls[0][2]).toBe('review-123');

    mocks.undo.mockResolvedValueOnce({ state: 'already-undone', reviewId: 'review-123', undoneAt: '2026-12-18T12:05:00.000Z', restoredCount: 0 });
    const already = await home.action(actionArgs(undoForm));
    expect(resultStatus(already)).toBe(200);
    expect(payload(already)).toMatchObject({ state: 'already-undone', restoredCount: 0 });

    mocks.undo.mockResolvedValueOnce({ state: 'not-found' });
    const missing = await home.action(actionArgs(undoForm));
    expect(resultStatus(missing)).toBe(404);
    expect(payload(missing)).toEqual({ state: 'not-found' });

    mocks.undo.mockResolvedValueOnce({ state: 'invalid' });
    const invalid = await home.action(actionArgs(undoForm));
    expect(resultStatus(invalid)).toBe(400);
    expect(payload(invalid)).toEqual({ state: 'invalid' });

    mocks.undo.mockResolvedValueOnce({ state: 'unavailable' });
    const unavailable = await home.action(actionArgs(undoForm));
    expect(resultStatus(unavailable)).toBe(503);
    expect(payload(unavailable)).toEqual({ state: 'unavailable' });

    mocks.undo.mockRejectedValueOnce(new WorkspaceAccessError('forbidden'));
    const forbidden = await rejectionResponse(home.action(actionArgs(undoForm)));
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('requires exactly one bounded reviewId for undo and preserves 405 and unknown-intent behavior', async () => {
    const malformed = [
      form([['intent', 'undo-review']]),
      form([['intent', 'undo-review'], ['reviewId', 'review-1'], ['reviewId', 'review-2']]),
      form([['intent', 'undo-review'], ['reviewId', '']]),
      form([['intent', 'undo-review'], ['reviewId', '   ']]),
      form([['intent', 'undo-review'], ['reviewId', 'x'.repeat(201)]]),
    ];
    for (const request of malformed) {
      const result = await home.action(actionArgs(request));
      expect(resultStatus(result)).toBe(400);
      expect(payload(result)).toEqual({ state: 'invalid' });
    }
    expect(mocks.undo).not.toHaveBeenCalled();

    const getResponse = await rejectionResponse(home.action(actionArgs(null, { method: 'GET' })));
    expect(getResponse.status).toBe(405);
    expect(getResponse.headers.get('Allow')).toBe('POST');

    const unknown = await home.action(actionArgs(form([['intent', 'not-an-intent']])));
    expect(resultStatus(unknown)).toBe(400);
    expect(payload(unknown)).toBeNull();
  });

  it('keeps the existing workflow and Reviewed paths and never reads a client timestamp', () => {
    const actionSource = between('export async function action', 'export function headers');
    expect(actionSource).toContain('isPolicyWorkflowIntent(intent)');
    expect(actionSource).toContain('return runPolicyFileWorkflowIntent({');
    expect(actionSource).toContain('reviewWorkspaceInboxShown(database, actor, { items })');
    expect(actionSource).toContain('undoWorkspaceInboxReview(database, actor, reviewId)');
    expect(actionSource.indexOf('isPolicyWorkflowIntent(intent)')).toBeLessThan(actionSource.indexOf("intent === 'review-shown'"));
    expect(actionSource.indexOf("intent === 'review-shown'")).toBeLessThan(actionSource.indexOf("if (intent !== 'review')"));
    expect(actionSource.indexOf("intent === 'undo-review'")).toBeLessThan(actionSource.indexOf("if (intent !== 'review')"));
    expect(actionSource.match(/markVisited\(/g)).toHaveLength(1);
    expect(actionSource).toContain('redirect(url.pathname + url.search, { headers })');
    expect(actionSource).not.toMatch(/capturedAt|form\.get\('now'\)|form\.get\('capturedAt'\)/u);
    expect(actionSource).toMatch(/if \(intent === 'review-shown'\) \{\s*const items = parseShownReviewItems\(form\);/u);
    expect(actionSource).toContain('const actor = { workspaceId: gate.workspaceId, userId: gate.userId };');
  });
});

describe('workspace home inbox shown-set review UI', () => {
  it('renders the exact-count shown label and hidden per-item fileId, position and eventId inputs', async () => {
    const en = await renderInbox(makeInbox(), { extraSearch: { view: 'compact' } });
    expect(en).toContain('Mark 2 shown changes read for me');
    expect(en).not.toContain('Mark all read');
    expect(en).toContain('name="intent" value="review-shown"');
    expect(en.match(/name="fileId"/gu)).toHaveLength(2);
    expect(en.match(/name="position"/gu)).toHaveLength(2);
    expect(en.match(/name="eventId"/gu)).toHaveLength(2);
    for (const value of ['file-a', '2', 'evt-a2', '1', 'evt-a1']) expect(en).toContain(`value="${value}"`);
    expect(en).toContain('action="/workspaces/team?view=compact"');
    expect(en).toContain('<fieldset class="workspace-home-inbox-review-group">');
    expect(en).toContain('<legend class="workspace-home-inbox-review-legend sr-only">Mark shown changes read</legend>');
    expect(en).toContain('Applies only to the 2 changes shown on this page, not other pages or the whole file.');
    expect(en).toContain('This changes only your personal read state, not shared workflow; new or later changes stay unread, and you can undo.');
    expect(en).not.toContain('role="status"');
    expect(en).not.toContain('role="alert"');
    expect(en).not.toContain('undo-review');
    expect(en).not.toContain('name="reviewId"');

    const one = await renderInbox(makeInbox({ items: [itemB1], files: [fileB], unreadTotal: 1, unreadFileCount: 1 }));
    expect(one).toContain('Mark 1 shown change read for me');
    expect(one).not.toContain('Mark 2 shown changes read for me');
    expect(one).toContain('Applies only to the 1 change shown on this page');

    const fr = await renderInbox(makeInbox(), { language: 'fr' });
    expect(fr).toContain('Marquer 2 changements affichés comme lus pour moi');
    expect(fr).toContain('S’applique seulement aux 2 changements affichés sur cette page, et non aux autres pages ni au dossier entier.');
    expect(fr).toContain('Cela change uniquement votre état de lecture personnel, pas le flux de travail partagé; les changements nouveaux ou ultérieurs restent non lus, et vous pouvez annuler.');
    const frOne = await renderInbox(makeInbox({ items: [itemB1], files: [fileB], unreadTotal: 1, unreadFileCount: 1 }), { language: 'fr' });
    expect(frOne).toContain('Marquer 1 changement affiché comme lu pour moi');
  });

  it('posts review fetchers to the current cursor URL and preserves paging search', async () => {
    const html = await renderInbox(makeInbox({ items: [itemB1], nextCursor: null, truncated: false }),
      { inboxAfter: 'opaque-cursor', extraSearch: { view: 'compact' } });
    expect(html).toContain('action="/workspaces/team?view=compact&after=opaque-cursor"');
    expect(html).toContain('Mark 1 shown change read for me');
    const source = between('function InboxReviewShown(', 'function InboxItem(');
    expect(source).toContain("useFetcher<WorkspaceInboxShownReviewResult>({ key: 'inbox-review-shown' })");
    expect(source).toContain("useFetcher<WorkspaceInboxReviewUndoResult>({ key: 'inbox-review-undo' })");
    expect(source).toContain('<reviewFetcher.Form method="post" action={destination}');
    expect(source).toContain('<undoFetcher.Form method="post" action={destination}');
    expect(homeSource).toContain('<InboxReviewShown inbox={inbox} destination={destination} language={language} headingRef={headingRef} />');
    expect(homeSource).not.toMatch(/reviewFetcher\.submit\([^)]*redirect/u);
  });

  it('hides the review action when there are no items or review is unavailable and keeps honest bound copy', async () => {
    const empty = await renderInbox(makeInbox({
      files: [], fileCount: 0, unreadTotal: 0, unreadFileCount: 0, items: [], nextCursor: null, truncated: false,
    }));
    expect(empty).not.toContain('Mark 1 shown change read for me');
    expect(empty).not.toContain('name="intent" value="review-shown"');
    expect(empty).not.toContain('name="fileId"');
    expect(empty).toContain('No unread changes in stored observations. This does not mean nothing changed at a source');
    expect(empty).not.toContain('role="status"');
    expect(empty).not.toContain('role="alert"');

    const unbound = await renderInbox(makeInbox({ reviewAvailable: false }));
    expect(unbound).not.toContain('Mark 2 shown changes read for me');
    expect(unbound).not.toContain('name="intent" value="review-shown"');
    expect(unbound).not.toContain('name="fileId"');
    expect(unbound).not.toContain('name="reviewId"');
    expect(unbound).toContain('Reviewing shown changes is temporarily unavailable. Unread state remains personal to you, and this view does not mean nothing changed at a source.');

    const fr = await renderInbox(makeInbox({ reviewAvailable: false }), { language: 'fr' });
    expect(fr).not.toContain('Marquer 2 changements affichés comme lus pour moi');
    expect(fr).toContain('La révision des changements affichés est temporairement indisponible. L’état non lu demeure personnel et cette vue ne signifie pas que rien n’a changé à la source.');
  });

  it('keeps EN and FR review feedback copy truthful, in parity, and free of all-clear or whole-action wording', () => {
    expect(copyShape(home.copy.fr)).toEqual(copyShape(home.copy.en));
    expect(home.copy.en.reviewSuccess(2, 1)).toBe('Marked 2 shown changes read for you; 1 was already read. This changes only your read state.');
    expect(home.copy.en.reviewSuccess(1, 0)).toBe('Marked 1 shown change read for you. This changes only your read state.');
    expect(home.copy.en.reviewSuccess(0, 2)).toBe('All 2 shown changes were already read for you. Nothing new was marked.');
    expect(home.copy.en.reviewUndone(2)).toBe('Undid review: 2 changes are unread again for you.');
    expect(home.copy.en.reviewUndone(1)).toBe('Undid review: 1 change is unread again for you.');
    expect(home.copy.en.reviewUndone(0)).toBe('Review undone; those changes were already read by your earlier receipt.');
    expect(home.copy.en.reviewError).toBe('Couldn’t mark the shown changes read. Nothing was changed. Try again.');
    expect(home.copy.en.reviewErrorUnavailable).toContain('temporarily unavailable');
    expect(home.copy.en.reviewUndoAlready).toContain('already undone');
    expect(home.copy.fr.reviewSuccess(2, 1)).toContain('2 changements affichés comme lus');
    expect(home.copy.fr.reviewSuccess(0, 2)).toContain('déjà lus');
    expect(home.copy.fr.reviewUndone(2)).toContain('2 changements sont de nouveau non lus');
    expect(home.copy.fr.reviewUndone(0)).toContain('reçu précédent');
    expect(home.copy.fr.reviewPending).not.toBe(home.copy.en.reviewPending);
    expect(home.copy.fr.reviewUndoLabel).not.toBe(home.copy.en.reviewUndoLabel);

    const copySource = homeSource.slice(homeSource.indexOf('const copy = {'), homeSource.indexOf('\ntype Language'));
    expect(copySource).not.toMatch(/mark all read|clear file|clear all|marquer tout|tout effacer/iu);
    expect(copySource).not.toMatch(/all[- ]clear|\bverified\b|\blate\b|vérifié|retard|hosted|legal deadline|M05/iu);
    expect(copySource).not.toMatch(/sample|example|demo|fake|mock|lorem|placeholder/iu);
    expect(homeSource).not.toContain('t.previewBound');
  });

  it('renders conditional status and alert regions only with results and wires Undo only after review success with reviewId', () => {
    const source = between('function InboxReviewShown(', 'function InboxItem(');
    expect(source).toContain("{feedback?.kind === 'review-success' && <div className=\"workspace-home-inbox-review-feedback\">");
    expect(source).toContain('<p role="status" aria-live="polite">');
    expect(source).toContain('{t.reviewSuccess(feedback.newlyRead, feedback.alreadyRead)}');
    expect(source).toContain('{feedback.reviewId && <undoFetcher.Form method="post" action={destination}');
    expect(source).toContain('<input type="hidden" name="intent" value="undo-review" />');
    expect(source).toContain('<input type="hidden" name="reviewId" value={feedback.reviewId} />');
    expect(source).toContain('aria-label={undoButtonAria(undoPending, t)}');
    expect(source).toContain("{feedback?.kind === 'review-error' && <p className=\"workspace-home-inbox-review-alert\" role=\"alert\">");
    expect(source).toContain("{feedback?.kind === 'undo-status' && <p className=\"workspace-home-inbox-review-status\" role=\"status\" aria-live=\"polite\">");
    expect(source).toContain("{feedback?.kind === 'undo-error' && <p className=\"workspace-home-inbox-review-alert\" role=\"alert\">");
    expect(homeSource).toContain('return reviewPending ? t.reviewPending : t.reviewShownLabel(count);');
    expect(homeSource).toContain('return undoPending ? t.reviewUndoing : t.reviewUndoAria;');
    expect(source).toContain('headingRef.current?.focus()');
    expect(source).toContain('const lastUndo = useRef(undoFetcher.data);');
    expect(source).toContain('if (undoFetcher.data === lastUndo.current) return;');
    expect(source).not.toMatch(/useEffect\(\(\) => \{\s*headingRef\.current\?\.focus\(\);\s*\}, \[\]\)/u);
    expect(source).not.toMatch(/role="(?:status|alert)"[^>]*>\s*<\/(?:p|div)>/u);
  });

  it('keeps review controls touch-safe, wrapping and focus-visible at 320px without regressing paging or hierarchy', () => {
    const group = block(homeCss, '.workspace-home-inbox-review-group');
    expect(group).toContain('display: grid');
    expect(group).toContain('justify-items: start');
    expect(block(homeCss, '.workspace-home-inbox-review-legend')).toContain('overflow-wrap: anywhere');
    expect(block(homeCss, '.workspace-home-inbox-review-note')).toContain('overflow-wrap: anywhere');
    const buttons = block(homeCss, '.workspace-home-inbox-review button');
    expect(buttons).toContain('min-block-size: 2.75rem');
    expect(buttons).toContain('min-inline-size: 2.75rem');
    expect(buttons).toContain('max-inline-size: 100%');
    expect(buttons).toContain('white-space: normal');
    expect(buttons).toContain('overflow-wrap: anywhere');
    const undo = block(homeCss, '.workspace-home-inbox-undo button');
    expect(undo).toContain('min-block-size: 2.75rem');
    expect(undo).toContain('min-inline-size: 2.75rem');
    expect(block(homeCss, '.workspace-home-inbox-review-feedback')).toContain('overflow-wrap: anywhere');
    expect(block(homeCss, '.workspace-home-inbox-review-alert')).toContain('overflow-wrap: anywhere');
    expect(homeCss).toContain('.workspace-home-inbox-review-form button:focus-visible');
    expect(homeCss).toContain('.workspace-home-inbox-undo button:focus-visible');
    expect(homeCss).toContain('outline: 2px solid var(--ring)');
    expect(homeCss).toContain('@media (width <= 22rem)');
    expect(homeCss).toContain('.workspace-home-inbox-review-group { justify-items: stretch; }');
    expect(homeCss).toContain('.workspace-home-inbox-undo button { inline-size: 100%; }');

    expect(homeSource.indexOf('<UnreadInbox')).toBeLessThan(homeSource.indexOf('<CoverageGaps'));
    expect(homeSource.indexOf('<CoverageGaps')).toBeLessThan(homeSource.indexOf('<nav className=\"workspace-home-secondary\"'));
    expect(homeSource).toContain('inboxAfter={loaderData.inboxAfter} inboxCursorInvalid={loaderData.inboxCursorInvalid}');
    expect(homeSource).toContain("<Link to={localeHref(workspaceFilesHref(workspaceId), language)}>{t.showAll}</Link>");
    expect(homeSource).toContain('{inbox.workflowAvailable ? t.assignmentsShared : t.assignmentsBound}');
  });
});
