import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, historyCopy, historyEventKindLabel, historyMatchReasonLabel, historyPrecisionLabel, observationLine } from '../services/home/app/policy-file-feed-copy';
import type { PolicyFileEvent, PolicyFileEventPage } from '../src/web/policy-file-events.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { PolicyFileHistory, policyFileEventPositionFromHash } from '../services/home/app/policy-file-history';

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

describe('durable file-event history UI contract', () => {
  const routeSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
  const historySource = readFileSync(new URL('../services/home/app/policy-file-history.tsx', import.meta.url), 'utf8');
  const historyServerSource = readFileSync(new URL('../services/home/app/policy-file-history.server.ts', import.meta.url), 'utf8');
  const feedSource = readFileSync(new URL('../services/home/app/policy-file-feed.tsx', import.meta.url), 'utf8');

  it('keeps durable history separately labeled after the bounded 20-record preview', () => {
    expect(routeSource.lastIndexOf('<PolicyFileHistory key=')).toBeGreaterThan(routeSource.lastIndexOf('<PolicyFileFeed feed='));
    expect(historyCopy.en.heading).toBe('Durable file-event history');
    expect(historyCopy.en.previewBoundary).toContain('20');
    expect(observationLine(undefined, 'en', 1)).toContain('Live preview limited to 20 records');
    expect(feedSource).not.toContain('listPage(');
    expect(routeSource).toContain('listPolicyFileHistoryPage(database, actor, url.searchParams)');
    expect(routeSource).toContain('const actor = { ...params, userId }');
  });

  it('keeps source-reported kind, language, date precision, citation and before/after values unmerged', () => {
    expect(historySource).toContain('historyEventKindLabel(event.eventKind, language)');
    expect(historySource).toContain('{event.language}');
    expect(historySource).toContain('<time dateTime={value.value}>');
    expect(historySource).toContain('formatDate(value.value, language)');
    expect(historySource).toContain('formatDateTime(value.value, language, value.timezone)');
    expect(historySource).toContain('value.precision');
    expect(historySource).toContain('function safeCitation(value: string | null | undefined)');
    expect(historySource).toContain('event.sourceUrl');
    expect(historySource).toContain('event.before');
    expect(historySource).toContain('event.after');
    expect(historySource).toContain('event.readAt ? t.read : t.unread');
    expect(historyCopy.en.noLegalEffect).toContain('not an assessment of legal effect');
    expect(historyCopy.en.sourceCoverage).toContain('independent source head');
  });

  it('renders Gazette removed with the approved source-reported label in EN and FR', () => {
    expect(historyEventKindLabel('removed', 'en')).toBe('Source feed reported removed');
    expect(historyEventKindLabel('removed', 'fr')).toBe('Le fil source signale : retiré');
    expect(historyCopy.en.noLegalEffect).toContain('not an assessment of legal effect');
    expect(historyCopy.fr.noLegalEffect).toContain('ne constitue pas une évaluation');
  });

  it('discloses separately stored match reasons in localized safe language without exposing criteria', () => {
    expect(historyMatchReasonLabel('watch-term-before', 'en')).toBe('Source-reported match on previous metadata side');
    expect(historyMatchReasonLabel('watch-term-after', 'en')).toBe('Source-reported match on current metadata side');
    expect(historyMatchReasonLabel('watch-term-before', 'fr')).toContain('métadonnées précédentes');
    expect(historyMatchReasonLabel('watch-term-after', 'fr')).toContain('métadonnées actuelles');
    expect(historyCopy.en.matchExplanationBoundary).toContain('not a full explanation of matched content');
    expect(historyCopy.fr.matchExplanationBoundary).toContain('n’expliquent pas complètement');
    expect(historySource).toContain('matchObservations={matchesByEventPosition.get(event.position) ?? []}');
    expect(historySource).toContain('historyMatchReasonLabel(reason, language)');
    expect(historySource).toContain('<summary>{t.matchDetails}</summary>');
    expect(historySource).toContain('{match.ruleRevisionId}');
    expect(historySource).not.toContain('matchedTerm');
    expect(historySource).not.toContain('rawSearchTerm');
    expect(historyCopy.en.noLegalEffect).toContain('not an assessment of legal effect');
    expect(historyCopy.fr.noLegalEffect).toContain('ne constitue pas une évaluation');
    expect(copyShape(historyCopy.fr)).toEqual(copyShape(historyCopy.en));
  });

  it('posts the rendered event identities with the captured snapshot and revalidates the exact page', () => {
    expect(historySource).toContain('name="snapshot"');
    expect(historySource).toContain('name="pageAfterPosition"');
    expect(historySource).toContain('name="position"');
    expect(historySource).toContain('name="eventId"');
    expect(historySource).toContain('aria-labelledby="policy-file-history-title"');
    expect(routeSource).toContain('markPolicyFileHistoryPageRead(options.database, options.actor, options.url, options.form)');
    expect(historyServerSource).toContain('page.events.length !== positions.length');
    expect(historyServerSource).toContain('snapshot.matchHighWater');
    expect(historyServerSource).toContain('left.matchHighWater === right.matchHighWater');
    expect(historyServerSource).toContain('event.position !== positions[index] || event.eventId !== eventIds[index]');
    expect(historyServerSource).toContain('store.markRead({ userId: actor.userId, snapshot: page.snapshot, positions })');
  });

  it('provides accessible pending, success, failure and empty states without an empty-page all-clear', () => {
    expect(historySource).toContain('pending={fetcher.state !== \'idle\'}');
    expect(historySource).toContain("role={resultIsError ? 'alert' : 'status'}");
    expect(historySource).toContain('<div role="alert">');
    expect(historySource).toContain('<EmptyDescription>{t.emptyCaveat}</EmptyDescription>');
    expect(historyCopy.en.emptyCaveat).toContain('does not confirm that no changes occurred');
    expect(historyCopy.en.historyUnavailable).toContain('does not confirm that no events occurred');
    expect(copyShape(historyCopy.fr)).toEqual(copyShape(historyCopy.en));
  });
});

const workspaceId = 'history-ui-workspace';
const fileId = 'history-ui-file';
const snapshot = { workspaceId, fileId, highWater: 11, matchHighWater: 0, filters: {}, filterKey: '{}' };

function historyEvent(overrides: Partial<PolicyFileEvent> = {}): PolicyFileEvent {
  return {
    eventId: 'evt-11', workspaceId, fileId, position: 11, source: 'gazette', nativeId: 'SOR/2026-1',
    language: 'en', revisionFingerprint: 'fp-2', eventKind: 'corrected', jurisdiction: 'federal', session: '45-1',
    sourceUrl: 'https://gazette.example/notice-11',
    published: { value: '2026-12-10', precision: 'day', timezone: null }, effective: null, event: null,
    firstObservedAt: '2026-12-16T18:00:00.000Z', predecessorFingerprint: 'fp-1',
    payload: { label: 'payload-only-marker' },
    before: { title: 'Old title', status: 'proposed', officialTitle: 'Old official' },
    after: { title: 'New title', status: 'final', officialTitle: 'Old official' },
    provenance: { adapter: 'gazette-route', marker: 'provenance-only-marker' },
    readAt: null, ...overrides,
  };
}

function historyPage(events: PolicyFileEvent[], extra: Partial<PolicyFileEventPage> = {}): PolicyFileEventPage {
  return { snapshot, events, matchObservations: [], matchObservationsTruncatedPositions: [], nextCursor: null, ...extra };
}

async function renderHistory(page: PolicyFileEventPage, language: 'en' | 'fr' = 'en', focusEventPosition: number | null = null) {
  const path = `/workspaces/${workspaceId}/files/${fileId}`;
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(PolicyFileHistory, {
      page, cursor: null, state: 'ready', language, focusEventPosition,
    }),
  }]);
  const context = await handler.query(new Request(`https://civicsignal.test${path}`));
  if (context instanceof Response) throw new Error('Expected static history route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

describe('file-event history comparison and deep-link rendering', () => {
  const routeSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
  const historySource = readFileSync(new URL('../services/home/app/policy-file-history.tsx', import.meta.url), 'utf8');
  it('renders field-level before/after values as del/ins with accessible labels instead of raw JSON', async () => {
    const html = await renderHistory(historyPage([historyEvent()]), 'en');
    expect(html).toContain('Source-reported before/after comparison');
    expect(html).toContain('<dt>Title</dt>');
    expect(html).toContain('<del class="policy-file-history-diff-side policy-file-history-diff-before">');
    expect(html).toContain('<ins class="policy-file-history-diff-side policy-file-history-diff-after">');
    expect(html).toContain('Removed — previous value');
    expect(html).toContain('Added — current value');
    expect(html).toContain('Old title');
    expect(html).toContain('New title');
    expect(html).not.toContain('&quot;title&quot;');
    expect(html).not.toContain('"officialTitle"');
    for (const match of html.matchAll(/<pre>([\s\S]*?)<\/pre>/gu)) {
      expect(match[1]).not.toContain('Old title');
      expect(match[1]).not.toContain('New title');
    }
  });

  it('keeps conflicting previous and current values side by side in one row', async () => {
    const html = await renderHistory(historyPage([historyEvent()]), 'en');
    const pairs = [...html.matchAll(/<div class="policy-file-history-diff-pair">([\s\S]*?)<\/div>/gu)].map(match => match[1] ?? '');
    expect(pairs.length).toBeGreaterThan(0);
    const titlePair = pairs.find(pair => pair.includes('Old title') && pair.includes('New title'));
    if (!titlePair) throw new Error('Expected a side-by-side title pair');
    expect(titlePair).toContain('<del');
    expect(titlePair).toContain('<ins');
    expect(titlePair.indexOf('<del')).toBeLessThan(titlePair.indexOf('<ins'));
    const text = await renderHistory(historyPage([historyEvent({ before: 'Original wording', after: 'Revised wording' })]), 'en');
    expect(text).toContain('Original wording');
    expect(text).toContain('Revised wording');
    expect(text).toContain('<dt>Value</dt>');
    expect(text).toContain('<del');
    expect(text).toContain('<ins');
  });

  it('shows an explicit comparison-unavailable state with the official source link when no predecessor exists', async () => {
    const added = historyPage([historyEvent({ eventKind: 'added', predecessorFingerprint: null, before: null, after: { title: 'First title' } })]);
    const html = await renderHistory(added, 'en');
    expect(html).toContain('Comparison unavailable: no previous value was captured for this event. Check the official source.');
    expect(html).toContain('href="https://gazette.example/notice-11"');
    expect(html).toContain('Open the official source');
    expect(html).toContain('Source-reported current value');
    expect(html).toContain('First title');
    expect(html).not.toContain('<del');
    expect(html).not.toContain('policy-file-history-diff-before');
    const fr = await renderHistory(added, 'fr');
    expect(fr).toContain('Comparaison indisponible');
    expect(fr).toContain('Ouvrir la source officielle');
    expect(fr).not.toContain('<del');
    const noSource = await renderHistory(historyPage([historyEvent({ before: null, after: { title: 'Only current' }, sourceUrl: null })]), 'en');
    expect(noSource).toContain('Comparison unavailable');
    expect(noSource).not.toContain('Open the official source');
    expect(noSource).not.toContain('<del');
  });

  it('keeps raw payload and provenance behind disclosures rather than in primary UI', async () => {
    const html = await renderHistory(historyPage([historyEvent()]), 'en');
    expect(html).toContain('<details class="policy-file-history-disclosure"><summary>Source-reported event details</summary><pre>');
    expect(html).toContain('payload-only-marker');
    expect(html).toContain('<details class="policy-file-history-disclosure"><summary>Source provenance</summary><pre>');
    expect(html).toContain('provenance-only-marker');
  });

  it('localizes source-reported and observed timestamps with time metadata and no raw ISO primary labels', async () => {
    const page = historyPage([historyEvent({
      published: { value: '2026-12-10T15:30:00-05:00', precision: 'instant', timezone: 'America/Toronto' },
      readAt: '2026-12-17T01:05:00.000Z',
    })]);
    const html = await renderHistory(page, 'en');
    expect(html).toContain('dateTime="2026-12-10T15:30:00-05:00"');
    expect(html).toContain(`>${formatDateTime('2026-12-10T15:30:00-05:00', 'en', 'America/Toronto')}</time>`);
    expect(html).toContain('Precision: instant (source-reported time) · Time zone: America/Toronto');
    expect(html).toContain('First observed by CivicSignal');
    expect(html).toContain(`>${formatDateTime('2026-12-16T18:00:00.000Z', 'en')}</time>`);
    expect(html).toContain('Read by you');
    expect(html).toContain(`>${formatDateTime('2026-12-17T01:05:00.000Z', 'en')}</time>`);
    expect(html).toContain('America/Toronto time');
    expect(html).not.toMatch(/>2026-12-10T15:30:00-05:00</u);
    expect(html).not.toMatch(/>2026-12-17T01:05:00\.000Z</u);
    expect(html).not.toMatch(/>2026-12-16T18:00:00\.000Z</u);
    const fr = await renderHistory(page, 'fr');
    expect(fr).toContain('Précision : instant (heure déclarée par la source) · Fuseau horaire : America/Toronto');
    expect(fr).toContain('Première observation par CivicSignal');
    expect(fr).toContain('Lu par vous');
    expect(fr).toContain('heure d’America/Toronto');
  });

  it('wires deep-link hash focus and visible target highlighting without changing event anchors', async () => {
    expect(policyFileEventPositionFromHash('#policy-file-event-11')).toBe(11);
    expect(policyFileEventPositionFromHash('#policy-file-event-0')).toBeNull();
    expect(policyFileEventPositionFromHash('#event-11')).toBeNull();
    expect(policyFileEventPositionFromHash('')).toBeNull();
    const html = await renderHistory(historyPage([historyEvent()]), 'en', 11);
    expect(html).toContain('id="policy-file-event-11"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('class="policy-file-history-event policy-file-history-event-target"');
    expect(html).toContain('data-deep-link-target="true"');
    expect(routeSource).toContain('policyFileEventPositionFromHash(useLocationHash())');
    expect(routeSource).toContain('focusEventPosition={focusEventPosition}');
    expect(historySource).toContain('heading.focus({ preventScroll: true })');
    expect(historySource).toContain("scrollIntoView({ block: 'start' })");
    expect(historySource).toContain('requestAnimationFrame');
    const other = await renderHistory(historyPage([historyEvent()]), 'en', 12);
    expect(other).not.toContain('policy-file-history-event-target');
    expect(other).not.toContain('data-deep-link-target="true"');
    const cssSource = readFileSync(new URL('../services/home/app/workspace-surfaces.css', import.meta.url), 'utf8');
    expect(cssSource).toContain('.policy-file-history-event-target > article');
    expect(cssSource).toContain('.policy-file-history-event h3:focus-visible');
    expect(cssSource).toContain('scroll-margin-block-start');
    expect(cssSource).toContain('.policy-file-history-diff-pair');
    expect(cssSource).toContain('@media (width <= 24rem)');
  });

  it('keeps snapshot, read-state form and pagination semantics unchanged', async () => {
    const page = historyPage([historyEvent()], { nextCursor: { ...snapshot, afterPosition: 11 } });
    const html = await renderHistory(page, 'en');
    expect(html).toContain('name="intent" value="mark-history-page-read"');
    expect(html).toContain('name="snapshot"');
    expect(html).toContain('name="pageAfterPosition" value="12"');
    expect(html).toContain('name="position" value="11"');
    expect(html).toContain('name="eventId" value="evt-11"');
    expect(html).toContain('Mark 1 shown event read for me');
    expect(html).toContain('Load earlier events');
    expect(html).toContain('historyCursor=');
  });

  it('keeps EN/FR history copy parity and localized precision labels', () => {
    expect(copyShape(historyCopy.fr)).toEqual(copyShape(historyCopy.en));
    expect(historyPrecisionLabel('day', 'en')).toBe('day');
    expect(historyPrecisionLabel('day', 'fr')).toBe('jour');
    expect(historyPrecisionLabel('instant', 'fr')).toContain('heure déclarée par la source');
    expect(historyCopy.fr.comparisonUnavailable).toContain('Comparaison indisponible');
    expect(formatDate('2026-12-10', 'en')).toBe(formatDate('2026-12-10', 'en'));
  });
});
