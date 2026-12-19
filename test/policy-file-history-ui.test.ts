import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, historyCopy, historyEventKindLabel, historyMatchReasonLabel, historyPrecisionLabel, observationLine } from '../services/home/app/policy-file-feed-copy';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { workflowCopy } from '../services/home/app/policy-file-workflow';
import type { PolicyFileEvent, PolicyFileEventPage } from '../src/web/policy-file-events.server';
import type { PolicyEventWorkflowState, PolicyWorkflowMember, PolicyWorkflowReadResult } from '../src/web/policy-file-workflow.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { PolicyFileHistory, historyComparisonCopy, policyFileEventPositionFromHash } from '../services/home/app/policy-file-history';

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function stripMarkup(value: string) {
  return value.replace(/<[^>]*>/gu, '').replace(/&amp;/gu, '&').replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>').replace(/&quot;/gu, '"').replace(/&#x27;/gu, "'");
}

function visualText(value: string) {
  return stripMarkup(value.replace(/<span class="sr-only">[\s\S]*?<\/span>/gu, ''));
}

function comparisonMarkup(html: string) {
  return /<section class="policy-file-history-comparison"[\s\S]*?<\/section>/u.exec(html)?.[0] ?? '';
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

async function renderHistory(page: PolicyFileEventPage, language: 'en' | 'fr' = 'en', focusEventPosition: number | null = null,
  extra: Partial<{ eventWorkflow: PolicyWorkflowReadResult; canWrite: boolean; assignableMembers: readonly PolicyWorkflowMember[] }> = {}) {
  const path = `/workspaces/${workspaceId}/files/${fileId}`;
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(PolicyFileHistory, {
      page, cursor: null, state: 'ready', language, focusEventPosition, ...extra,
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
  it('renders field-level before/after values as del/ins with word-level marks and accessible labels instead of raw JSON', async () => {
    const html = await renderHistory(historyPage([historyEvent()]), 'en');
    const comparison = comparisonMarkup(html);
    const text = visualText(comparison);
    expect(html).toContain('Source-reported before/after comparison');
    expect(comparison).toContain('<dt>Title</dt>');
    expect(comparison).toContain('<del class="policy-file-history-diff-side policy-file-history-diff-before">');
    expect(comparison).toContain('<ins class="policy-file-history-diff-side policy-file-history-diff-after">');
    expect(comparison).toContain('Removed — previous value');
    expect(comparison).toContain('Added — current value');
    expect(comparison).toContain('<del class="policy-file-history-diff-mark policy-file-history-diff-mark--removed"><span class="sr-only">Removed text: </span>Old</del> title');
    expect(comparison).toContain('<ins class="policy-file-history-diff-mark policy-file-history-diff-mark--added"><span class="sr-only">Added text: </span>New</ins> title');
    expect(text).toContain('Old title');
    expect(text).toContain('New title');
    expect(comparison).not.toContain('&quot;title&quot;');
    expect(comparison).not.toContain('"officialTitle"');
    for (const match of html.matchAll(/<pre>([\s\S]*?)<\/pre>/gu)) {
      expect(match[1]).not.toContain('Old title');
      expect(match[1]).not.toContain('New title');
    }
  });

  it('keeps conflicting previous and current values side by side in one row', async () => {
    const html = await renderHistory(historyPage([historyEvent()]), 'en');
    const pairs = [...html.matchAll(/<div class="policy-file-history-diff-pair">([\s\S]*?)<\/div>/gu)].map(match => match[1] ?? '');
    expect(pairs.length).toBeGreaterThan(0);
    const titlePair = pairs.find(pair => visualText(pair).includes('Old title') && visualText(pair).includes('New title'));
    if (!titlePair) throw new Error('Expected a side-by-side title pair');
    expect(titlePair).toContain('<del class="policy-file-history-diff-side policy-file-history-diff-before">');
    expect(titlePair).toContain('<ins class="policy-file-history-diff-side policy-file-history-diff-after">');
    expect(titlePair).toContain('policy-file-history-diff-mark--removed');
    expect(titlePair).toContain('policy-file-history-diff-mark--added');
    expect(titlePair.indexOf('<del')).toBeLessThan(titlePair.indexOf('<ins'));
    const text = await renderHistory(historyPage([historyEvent({ before: 'Original wording', after: 'Revised wording' })]), 'en');
    const comparison = comparisonMarkup(text);
    const plain = visualText(comparison);
    expect(plain).toContain('Original wording');
    expect(plain).toContain('Revised wording');
    expect(comparison).toContain('<dt>Value</dt>');
    expect(comparison).toContain('<del');
    expect(comparison).toContain('<ins');
  });

  it('marks only changed string segments inline and preserves non-string added, removed and changed sides', async () => {
    const html = await renderHistory(historyPage([historyEvent({
      eventKind: 'corrected',
      before: { body: 'The quick brown fox\njumps over the lazy dog', count: 3, flag: true, removed: 'gone' },
      after: { body: 'The slow brown fox\njumps over the sleepy dog', count: 4, flag: true, added: 'new' },
    })]), 'en');
    const comparison = comparisonMarkup(html);
    const removedMarks = [...comparison.matchAll(/<del class="policy-file-history-diff-mark policy-file-history-diff-mark--removed">([\s\S]*?)<\/del>/gu)]
      .map(match => stripMarkup(match[1] ?? ''));
    const addedMarks = [...comparison.matchAll(/<ins class="policy-file-history-diff-mark policy-file-history-diff-mark--added">([\s\S]*?)<\/ins>/gu)]
      .map(match => stripMarkup(match[1] ?? ''));
    expect(removedMarks).toEqual(['Removed text: quick', 'Removed text: lazy']);
    expect(addedMarks).toEqual(['Added text: slow', 'Added text: sleepy']);
    expect(comparison).toContain(' brown fox\njumps over the ');
    const plain = visualText(comparison);
    expect(plain).toContain('The quick brown fox\njumps over the lazy dog');
    expect(plain).toContain('The slow brown fox\njumps over the sleepy dog');
    expect(comparison).toContain('<dt>Count</dt>');
    expect(comparison).toContain('<span class="policy-file-history-diff-text" lang="en">3</span>');
    expect(comparison).toContain('<span class="policy-file-history-diff-text" lang="en">4</span>');
    expect(comparison).toContain('<dt>Removed</dt>');
    expect(comparison).toContain('<dt>Added</dt>');
    expect(comparison).not.toContain('Flag');
  });

  it('bounds very long changed strings while keeping the full value accessible', async () => {
    const longBefore = 'start ' + 'alpha '.repeat(600) + 'end';
    const longAfter = 'start ' + 'beta '.repeat(600) + 'end';
    const html = await renderHistory(historyPage([historyEvent({ before: { body: longBefore }, after: { body: longAfter } })]), 'en');
    const comparison = comparisonMarkup(html);
    expect(comparison).toContain('policy-file-history-diff-text policy-file-history-diff-text--long');
    expect(comparison).toContain('tabindex="0"');
    expect(comparison).toContain('role="group"');
    expect(comparison).toContain('aria-label="Scrollable full value"');
    expect(comparison).toContain(longBefore);
    expect(comparison).toContain(longAfter);
    expect(comparison).not.toContain('policy-file-history-diff-mark--removed');
    expect(comparison).not.toContain('policy-file-history-diff-mark--added');
    const cssSource = readFileSync(new URL('../services/home/app/workspace-surfaces.css', import.meta.url), 'utf8');
    expect(cssSource).toContain('.policy-file-history-diff-text--long {');
    expect(cssSource).toContain('max-block-size: 12rem;');
    expect(cssSource).toContain('overflow: auto;');
    expect(cssSource).toContain('white-space: pre-wrap;');
    expect(cssSource).toContain('overflow-wrap: anywhere;');
  });

  it('tags compared source values with the source language rather than the UI language', async () => {
    const frEvent = historyEvent({ language: 'fr', before: { title: 'Ancien titre' }, after: { title: 'Nouveau titre' } });
    const enUi = await renderHistory(historyPage([frEvent]), 'en');
    const enComparison = comparisonMarkup(enUi);
    expect(enComparison).toContain('data-source-language="fr"');
    expect(enComparison).toContain('policy-file-history-diff-text" lang="fr"');
    expect(enComparison).toContain('Removed text: ');
    expect(enComparison).toContain('Ancien');
    expect(enUi).toContain('<dt>Source language</dt><dd><span lang="fr">fr</span></dd>');
    const frUi = comparisonMarkup(await renderHistory(historyPage([historyEvent({
      language: 'en', before: { title: 'Old title' }, after: { title: 'New title' },
    })]), 'fr'));
    expect(frUi).toContain('data-source-language="en"');
    expect(frUi).toContain('policy-file-history-diff-text" lang="en"');
    expect(frUi).toContain('Texte retiré: ');
    const unknown = comparisonMarkup(await renderHistory(historyPage([historyEvent({ language: 'unknown' })]), 'en'));
    expect(unknown).toContain('data-source-language="unknown"');
    expect(unknown).not.toContain('lang=');
  });

  it('shows explicit comparison-unavailable notes for both-null events without inferring from payload', async () => {
    for (const eventKind of ['corrected', 'changed', 'translated', 'removed', 'withdrawn', 'status-change'] as const) {
      const html = await renderHistory(historyPage([historyEvent({
        eventKind, before: null, after: null, payload: { title: 'payload-only-marker', changed: true },
      })]), 'en');
      const comparison = comparisonMarkup(html);
      expect(comparison).toContain('Source-reported before/after comparison');
      expect(comparison).toContain('Comparison unavailable: no previous value was captured for this event. Check the official source.');
      expect(comparison).toContain('href="https://gazette.example/notice-11"');
      expect(comparison).toContain('Open the official source');
      expect(comparison).not.toContain('This comparison is not an assessment of legal effect.');
      expect(html).toContain('Values are shown as source-reported event data. This comparison is not an assessment of legal effect.');
      expect(html.match(/This comparison is not an assessment of legal effect\./gu)).toHaveLength(1);
      expect(comparison).toContain('data-comparison-state="unavailable"');
      expect(comparison).not.toContain('payload-only-marker');
      expect(comparison).not.toContain('<del');
      expect(comparison).not.toContain('<ins');
      expect(comparison).not.toContain('policy-file-history-diff');
    }
    for (const eventKind of ['added', 'published'] as const) {
      const html = await renderHistory(historyPage([historyEvent({
        eventKind, predecessorFingerprint: null, before: null, after: null, payload: { title: 'payload-only-marker' },
      })]), 'en');
      const comparison = comparisonMarkup(html);
      expect(comparison).toContain('Not available in this event.');
      expect(comparison).not.toContain('Comparison unavailable');
      expect(comparison).toContain('data-comparison-state="not-available"');
      expect(comparison).toContain('Open the official source');
      expect(comparison).not.toContain('payload-only-marker');
      expect(comparison).not.toContain('<del');
      expect(comparison).not.toContain('<ins');
    }
    const fr = await renderHistory(historyPage([historyEvent({ eventKind: 'changed', before: null, after: null, sourceUrl: null })]), 'fr');
    const frComparison = comparisonMarkup(fr);
    expect(frComparison).toContain('Comparaison indisponible');
    expect(fr).toContain('ne constitue pas une évaluation de l’effet juridique');
    expect(frComparison).not.toContain('Ouvrir la source officielle');
    expect(frComparison).not.toContain('payload-only-marker');
  });

  it('keeps truthful no-changes copy when both sides serialize identically', async () => {
    const same = { title: 'Same', nested: { a: 1, b: [true, null] } };
    const html = await renderHistory(historyPage([historyEvent({ before: same, after: same })]), 'en');
    const comparison = comparisonMarkup(html);
    expect(comparison).toContain('data-comparison-state="no-changes"');
    expect(comparison).toContain('The source-reported previous and current values match.');
    expect(html).toContain('Values are shown as source-reported event data. This comparison is not an assessment of legal effect.');
    expect(html.match(/This comparison is not an assessment of legal effect\./gu)).toHaveLength(1);
    expect(comparison).not.toContain('<del');
    expect(comparison).not.toContain('<ins');
    const fr = comparisonMarkup(await renderHistory(historyPage([historyEvent({ before: same, after: same })]), 'fr'));
    expect(fr).toContain('Les valeurs précédente et actuelle déclarées par la source correspondent.');
  });

  it('shows removed values with the official source link when no current side was captured', async () => {
    const comparison = comparisonMarkup(await renderHistory(historyPage([historyEvent({
      eventKind: 'removed', before: { title: 'Old title' }, after: null,
    })]), 'en'));
    expect(comparison).toContain('data-comparison-state="missing-current"');
    expect(comparison).toContain('Not available in this event.');
    expect(comparison).toContain('href="https://gazette.example/notice-11"');
    expect(comparison).toContain('Open the official source');
    expect(comparison).toContain('<del class="policy-file-history-diff-side policy-file-history-diff-before">');
    expect(comparison).toContain('Old title');
    expect(comparison).not.toContain('<ins');
    expect(comparison).not.toContain('payload-only-marker');
  });

  it('preserves source, native ID, source language and official citation context around comparisons', async () => {
    const html = await renderHistory(historyPage([historyEvent({ language: 'fr' })]), 'en');
    expect(html).toContain('<dt>Source</dt><dd>gazette</dd>');
    expect(html).toContain('<dt>Source record ID</dt><dd>SOR/2026-1</dd>');
    expect(html).toContain('<dt>Source language</dt><dd><span lang="fr">fr</span></dd>');
    expect(html).toContain('<dt>Official source citation</dt><dd><a href="https://gazette.example/notice-11">https://gazette.example/notice-11</a></dd>');
    expect(html).toContain('This label is source-reported and is not an assessment of legal effect.');
    expect(html.match(/This label is source-reported and is not an assessment of legal effect\./gu)).toHaveLength(1);
    expect(html).toContain('Values are shown as source-reported event data. This comparison is not an assessment of legal effect.');
    expect(html).toContain('<details class="policy-file-history-disclosure"><summary>Event record details</summary><dl class="policy-file-history-metadata">');
    const twoEvents = await renderHistory(historyPage([historyEvent(), historyEvent({ eventId: 'evt-10', position: 10 })]), 'en');
    expect(twoEvents.match(/This label is source-reported and is not an assessment of legal effect\./gu)).toHaveLength(1);
    expect(twoEvents.match(/This comparison is not an assessment of legal effect\./gu)).toHaveLength(1);
    expect(twoEvents.match(/<summary>Event record details<\/summary>/gu)).toHaveLength(2);
    const comparison = comparisonMarkup(html);
    expect(comparison).toContain('lang="fr"');
  });

  it('keeps local comparison copy EN/FR parity with no legal-effect, all-clear or hosted claims', async () => {
    expect(copyShape(historyComparisonCopy.fr)).toEqual(copyShape(historyComparisonCopy.en));
    expect(historyComparisonCopy.en.inlineRemoved).toBe('Removed text');
    expect(historyComparisonCopy.fr.inlineRemoved).toBe('Texte retiré');
    expect(historyComparisonCopy.en.inlineAdded).toBe('Added text');
    expect(historyComparisonCopy.fr.inlineAdded).toBe('Texte ajouté');
    const localCopy = [...Object.values(historyComparisonCopy.en), ...Object.values(historyComparisonCopy.fr)].join(' ');
    expect(localCopy).not.toMatch(/legal effect|all clear|all-clear|hosted|in force|binding|proves/iu);
    expect(historySource).toContain('historyCopy[language]');
    expect(historySource).toContain('t.comparisonBoundary');
    expect(historySource).toContain('t.noLegalEffect');
    const frComparison = comparisonMarkup(await renderHistory(historyPage([historyEvent({
      language: 'fr', before: { title: 'Ancien titre' }, after: { title: 'Nouveau titre' },
    })]), 'fr'));
    expect(frComparison).toContain('Texte retiré: ');
    expect(frComparison).toContain('Texte ajouté: ');
    expect(frComparison).toContain('lang="fr"');
  });

  it('stacks comparison sides on narrow viewports and styles word-level marks with accessible wrapping', () => {
    const cssSource = readFileSync(new URL('../services/home/app/workspace-surfaces.css', import.meta.url), 'utf8');
    expect(cssSource).toContain('.policy-file-history-diff-pair {\n  display: grid;\n  grid-template-columns: repeat(2, minmax(0, 1fr));');
    expect(cssSource).toContain('@media (width <= 40rem) {\n  .policy-file-history-diff-pair { grid-template-columns: minmax(0, 1fr); }\n}');
    expect(cssSource).toContain('@container workspace-main (width < 40rem) {\n  .policy-file-history-diff-pair { grid-template-columns: minmax(0, 1fr); }\n}');
    expect(cssSource).toContain('.policy-file-history-diff del.policy-file-history-diff-mark--removed');
    expect(cssSource).toContain('text-decoration: line-through;');
    expect(cssSource).toContain('.policy-file-history-diff ins.policy-file-history-diff-mark--added');
    expect(cssSource).toContain('text-decoration: underline;');
    expect(cssSource).toContain('@media (width <= 24rem) {\n  .policy-file-history-diff-row { grid-template-columns: minmax(0, 1fr); }');
    expect(historySource).toContain('aria-labelledby={headingId}');
    expect(historySource).toContain('tabIndex={0} role="group" aria-label={c.scrollableValue}');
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
describe('S8 durable history shared workflow rendering', () => {
  const routeSource = readFileSync(new URL('../services/home/app/routes/policy-file.tsx', import.meta.url), 'utf8');
  const historySource = readFileSync(new URL('../services/home/app/policy-file-history.tsx', import.meta.url), 'utf8');
  const workflowKey = `${fileId}:11`;
  const assignableMembers: PolicyWorkflowMember[] = [
    { userId: 'u-amara', name: 'Amara Owner' },
    { userId: 'u-bao', name: 'Bao Backup' },
  ];
  const openState: PolicyEventWorkflowState = {
    eventId: 'evt-11', position: 11, status: 'open',
    assignee: { userId: 'u-amara', name: 'Amara Owner', eligible: true },
    backup: { userId: 'u-former', name: 'Former Backup', eligible: false },
    dueDate: '2026-12-24', resolved: null,
    history: [{
      sequence: 1, action: 'assign', actor: { userId: 'u-bao', name: 'Bao Backup' },
      createdAt: '2026-12-17T15:00:00.000Z',
      assignee: { userId: 'u-amara', name: 'Amara Owner', eligible: true },
      backup: { userId: 'u-former', name: 'Former Backup', eligible: false },
      dueDate: '2026-12-24', outcome: null,
    }],
    historyTruncated: false,
  };
  const resolvedState: PolicyEventWorkflowState = {
    ...openState, status: 'resolved',
    resolved: { outcome: 'Committee follow-up completed.', actor: { userId: 'u-bao', name: 'Bao Backup' }, createdAt: '2026-12-18T15:00:00.000Z' },
    history: [...openState.history, {
      sequence: 2, action: 'resolve', actor: { userId: 'u-bao', name: 'Bao Backup' },
      createdAt: '2026-12-18T15:00:00.000Z', assignee: null, backup: null, dueDate: null,
      outcome: 'Committee follow-up completed.',
    }],
  };

  it('renders the shared reader summary, former-member eligibility and resolution history in EN and FR', async () => {
    const html = await renderHistory(historyPage([historyEvent()]), 'en', null,
      { eventWorkflow: { available: true, states: { [workflowKey]: openState } }, canWrite: false });
    expect(html).toContain('Shared assignment and resolution');
    expect(html).toContain('Amara Owner');
    expect(html).toContain('Former Backup · Former member — no longer has access');
    expect(html).toContain(`>${formatDate('2026-12-24', 'en')}</time>`);
    expect(html).toContain('Open');
    expect(html).not.toContain('value="assign-event"');
    expect(html).not.toContain('value="resolve-event"');
    expect(html).not.toContain('value="reopen-event"');
    expect(html).not.toContain('<select');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('name="outcome"');
    expect(html).not.toContain('name="assigneeUserId"');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');

    const resolved = await renderHistory(historyPage([historyEvent()]), 'en', null,
      { eventWorkflow: { available: true, states: { [workflowKey]: resolvedState } }, canWrite: false });
    expect(resolved).toContain('Resolved');
    expect(resolved).toContain('Committee follow-up completed.');
    expect(resolved).toContain('Bao Backup');
    expect(resolved).toContain(`>${formatDateTime('2026-12-18T15:00:00.000Z', 'en')}</time>`);
    expect(resolved).toContain('Shared workflow history');
    expect(resolved).toContain('Assigned');
    expect(resolved).toContain('Resolved');

    const fr = await renderHistory(historyPage([historyEvent()]), 'fr', null,
      { eventWorkflow: { available: true, states: { [workflowKey]: resolvedState } }, canWrite: false });
    expect(fr).toContain('Attribution et résolution partagées');
    expect(fr).toContain('Résolu');
    expect(fr).toContain('Ancien membre — n’a plus accès');
    expect(fr).toContain('Résultat de la résolution');
  });

  it('renders editor assign/resolve/reopen forms with bounded structural fields and destinations', async () => {
    const open = await renderHistory(historyPage([historyEvent()]), 'en', null,
      { eventWorkflow: { available: true, states: { [workflowKey]: openState } }, canWrite: true, assignableMembers });
    expect(open).toContain('value="assign-event"');
    expect(open).toContain('value="resolve-event"');
    expect(open).toContain('name="fileId" value="' + fileId + '"');
    expect(open).toContain('name="eventId" value="evt-11"');
    expect(open).toContain('name="position" value="11"');
    expect(open).toContain('name="assigneeUserId" required=""');
    expect(open).toContain('name="outcome" required="" maxLength="1000"');
    expect(open).toContain('type="date"');
    expect(open).toContain('action="/workspaces/' + workspaceId + '/files/' + fileId + '"');
    expect(open.match(/<form/g)).toHaveLength(3);
    expect(open).not.toContain('readState');
    expect(open).not.toContain('name="body"');

    const resolved = await renderHistory(historyPage([historyEvent()]), 'en', null,
      { eventWorkflow: { available: true, states: { [workflowKey]: resolvedState } }, canWrite: true, assignableMembers });
    expect(resolved).toContain('value="reopen-event"');
    expect(resolved).not.toContain('value="assign-event"');
    expect(resolved).not.toContain('value="resolve-event"');
    expect(resolved.match(/<form/g)).toHaveLength(2);
  });

  it('falls back honestly when the shared workflow is unavailable and shows null state as unassigned/open', async () => {
    const unavailable = await renderHistory(historyPage([historyEvent()]), 'en', null,
      { eventWorkflow: { available: false, states: {} }, canWrite: true, assignableMembers });
    expect(unavailable).toContain('Shared assignment is temporarily unavailable.');
    expect(unavailable).not.toContain('value="assign-event"');
    expect(unavailable).not.toContain('value="resolve-event"');
    expect(unavailable).not.toContain('value="reopen-event"');
    expect(unavailable).not.toContain('<select');
    expect(unavailable).not.toContain('<textarea');
    const fr = await renderHistory(historyPage([historyEvent()]), 'fr', null,
      { eventWorkflow: { available: false, states: {} }, canWrite: true, assignableMembers });
    expect(fr).toContain('L’attribution partagée est temporairement indisponible.');

    const nullState = await renderHistory(historyPage([historyEvent()]), 'en', null,
      { eventWorkflow: { available: true, states: {} }, canWrite: false });
    expect(nullState).toContain('Unassigned');
    expect(nullState).toContain('Open');
    expect(nullState).toContain('No due date');
  });

  it('loads and passes workflow state through the file route and keeps copy parity', () => {
    expect(routeSource).toContain('readPolicyEventWorkflow(database, actor, refs)');
    expect(routeSource).toContain('eventWorkflow, assignableMembers,');
    expect(routeSource).toContain('eventWorkflow={eventWorkflow} canWrite={workspace.canWritePolicy} assignableMembers={assignableMembers}');
    expect(historySource).toContain('policyEventWorkflowKey(event.fileId, event.position)');
    expect(historySource).toContain('<PolicyFileWorkflow language={language} available={workflowAvailable} state={workflow}');
    expect(historySource).toContain('destination={location.pathname + location.search}');
    expect(copyShape(workflowCopy.fr)).toEqual(copyShape(workflowCopy.en));
  });
});
