import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, MemoryRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL } from '../src/corpora/consultations';
import type { WorkspaceFeedFile, WorkspaceFeedResult, WorkspaceFeedRow } from '../src/web/workspace-feed';
import { workspaceFeedCopy } from '../services/home/app/workspace-feed-copy';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceFeedView } from '../services/home/app/workspace-feed-page';

const workspaceId = 'ws';
const observation = {
  outcome: 'partial' as const, attemptedAt: '2026-12-16T12:00:00Z', lastSuccessAt: '2026-12-16T12:00:00Z',
  coverageThrough: null, latestDocumentAt: '2026-12-15', monitoredLanguages: ['en'] as ('en' | 'fr')[],
};
const alpha: WorkspaceFeedFile = {
  id: 'alpha', title: 'Clean electricity', state: 'available', hasCriteria: true,
  coverage: [
    { source: 'gazette', state: 'partial' },
    { source: 'note', state: 'covered' },
    { source: 'consultation', state: 'covered' },
    { source: 'committee', state: 'not-covered' },
  ],
  observation, checkedAt: '2026-12-16T12:00:00Z', rowCount: 4, truncated: true,
  hiddenExclusionCount: 2, dismissedCount: 1,
};
const beta: WorkspaceFeedFile = {
  id: 'beta', title: 'Housing', state: 'unavailable', hasCriteria: false,
  coverage: [], observation: null, checkedAt: null, rowCount: 0, truncated: false,
  hiddenExclusionCount: 0, dismissedCount: 0,
};
const consultationMetadata = {
  id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language: 'en' as const,
  title: 'Accessibility consultation', issuer: 'Employment and Social Development Canada',
  statusCode: 'O', status: 'Open', startDate: '2026-10-27', endDate: '2027-01-29',
  officialUrl: 'https://www.canada.ca/en/consultation.html', sourceLinkKind: 'official' as const, sourceLinkGap: false,
  observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
};
const longHansardTitle = 'Long Hansard title about federal housing supply, climate adaptation, rural infrastructure and intergovernmental transfers that must remain fully readable at 320px without truncation';
const rows: WorkspaceFeedRow[] = [
  {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'gazette:1', source: 'gazette', kind: 'notice',
    title: 'Consultation notice',
    meta: { type: 'Notice', subtype: 'Consultation notice', date: '2026-12-15', dateISO: '2026-12-15', language: 'fr',
      deadlineState: 'stated', deadline: '2026-12-20', deadlineDateISO: '2026-12-20' },
    officialUrl: 'https://gazette.example/notice', matchReasons: ['term'], flags: ['priority'], dismissed: false,
    saved: false, tracked: false, readerContentState: 'metadata-only',
  },
  {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'evidence:1', source: 'evidence', kind: 'Provision',
    title: 'Saved provision',
    meta: { type: 'Followed provision', dateISO: '2026-12-12', date: '2026-12-12', language: 'en' },
    officialUrl: null, matchReasons: ['saved'], flags: [], dismissed: false, saved: false, tracked: true,
    readerContentState: 'excerpt', readerExcerpt: 'Honest server excerpt.',
  },
  {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'hansard:1', source: 'hansard', kind: 'speech',
    title: longHansardTitle,
    meta: { type: 'Speech', speaker: 'A. Speaker', dateISO: '2026-12-11', date: '2026-12-11', language: 'en' },
    officialUrl: null, matchReasons: ['term', 'question'], flags: [], dismissed: false, saved: false, tracked: false,
    readerContentState: 'metadata-only', readerExcerpt: 'FORBIDDEN METADATA EXCERPT',
  },
  {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'consultation:proof:en', source: 'consultation',
    kind: 'consultation', title: 'Accessibility consultation',
    meta: { type: 'Consultation', subtype: 'Employment and Social Development Canada · Open',
      date: '2026-10-27', dateISO: '2026-10-27', deadline: '2027-01-29', deadlineState: 'stated',
      deadlineDateISO: '2027-01-29', language: 'en', attribution: CONSULTATION_ATTRIBUTIONS.en },
    officialUrl: consultationMetadata.officialUrl, matchReasons: ['term'], flags: [], dismissed: false,
    saved: false, tracked: false, evidenceProof: 'fixture-proof-consultation',
    sourceKey: 'fixture-source-consultation', consultation: consultationMetadata,
    readerContentState: 'metadata-only', readerExcerpt: 'FORBIDDEN CONSULTATION EXCERPT',
  },
];
const data: WorkspaceFeedResult = {
  files: [alpha, beta], rows, fileCount: 3, fileLimit: 12, filesTruncated: true,
  rowLimit: 60, totalRowCount: 6, rowsTruncated: true, language: 'en', generatedAt: '2026-12-17T12:00:00Z',
};

function render(element: ReactElement) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

function renderAt(search: string, language: 'en' | 'fr' = 'en', dataOverride: WorkspaceFeedResult = data) {
  return renderToStaticMarkup(createElement(MemoryRouter,
    { initialEntries: [`/workspaces/${workspaceId}/feed${search}`] },
    createElement(WorkspaceFeedView, { workspaceId, data: dataOverride, language })));
}

async function renderDataFeed(search: string, options: {
  language?: 'en' | 'fr'; data?: WorkspaceFeedResult; flagsEnabled?: boolean; readerEnabled?: boolean;
  canWrite?: boolean; canBrief?: boolean;
} = {}) {
  const path = `/workspaces/${workspaceId}/feed`;
  const language = options.language ?? 'en';
  const handler = createStaticHandler([{
    path,
    Component: () => createElement(WorkspaceFeedView, {
      workspaceId, data: options.data ?? data, language,
      flagsEnabled: options.flagsEnabled ?? false, readerEnabled: options.readerEnabled ?? false,
      canWrite: options.canWrite ?? false, canBrief: options.canBrief ?? false,
    }),
  }]);
  const context = await handler.query(new Request(`https://civicsignal.test${path}${search}`));
  if (context instanceof Response) throw new Error('Expected static feed route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

function stripSrOnly(html: string) {
  return html.replace(/<span class="sr-only">[\s\S]*?<\/span>/gu, '');
}

function cardFor(html: string, title: string) {
  const titleIndex = html.indexOf(title);
  if (titleIndex < 0) throw new Error('missing card title ' + title);
  const start = html.lastIndexOf('<li class="workspace-feed-card"', titleIndex);
  const end = html.indexOf('</article></li>', titleIndex);
  if (start < 0 || end < 0) throw new Error('missing card bounds for ' + title);
  return html.slice(start, end + 14);
}

function filesFor(html: string) {
  const start = html.indexOf('<section class="workspace-feed-files"');
  if (start < 0) throw new Error('missing files section');
  return html.slice(start, html.indexOf('</section>', start));
}

function noteFor(html: string) {
  const start = html.indexOf('<footer id="workspace-feed-coverage-note"');
  if (start < 0) throw new Error('missing coverage note');
  return html.slice(start, html.indexOf('</footer>', start) + 9);
}

function coverageFor(html: string) {
  const start = html.indexOf('id="workspace-feed-coverage"');
  return html.slice(start);
}

function cssRule(source: string, selector: string): string {
  let start = source.indexOf(selector);
  while (start >= 0) {
    const next = source[start + selector.length];
    if (next === undefined || /[\s,:{]/u.test(next)) break;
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

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function copyStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(copyStrings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(copyStrings);
  return [];
}

describe('workspace feed anti-slop cleanup', () => {
  it('keeps one quiet coverage note in the secondary section, not a hero warning card or repeated footer prose', () => {
    const english = renderAt('', 'en');
    expect(english).not.toContain('workspace-feed-legend');
    expect(english.match(/Bounded live preview/gu)).toHaveLength(1);
    expect(english).not.toContain('workspace-feed-hero');
    expect(english).not.toContain('class="workspace-feed-stat"');
    expect(english).not.toContain('workspace-feed-chip');
    expect(english).not.toContain('workspace-feed-rail');
    const headerStart = english.indexOf('<header class="workspace-feed-header">');
    expect(headerStart).toBeGreaterThan(-1);
    const header = english.slice(headerStart, english.indexOf('</header>', headerStart));
    expect(header).toContain('<h1 id="workspace-feed-title">Feed</h1>');
    expect(header).toContain('Triage unread in Inbox');
    expect(header).not.toContain('Policy files');
    expect(header).not.toContain('Bounded live preview');
    expect(header).not.toContain('all-clear');
    expect(header).not.toContain('Preview bounds');

    const note = noteFor(english);
    expect(note).toContain('role="note"');
    expect(note).toContain('Bounded live preview');
    expect(note).toContain('never an all-clear');
    expect(note).toContain('4 records are shown, but 2 source checks or files are incomplete or unavailable; this is not an all-clear.');
    expect(coverageFor(english)).toContain('Preview assembled:');
    expect(english.indexOf('Bounded live preview')).toBeGreaterThan(english.indexOf('id="workspace-feed-coverage"'));
    expect(english.indexOf('id="workspace-feed-coverage-note"')).toBeGreaterThan(english.indexOf('<ul class="workspace-feed-stream"'));
    const noteStart = english.indexOf('<footer id="workspace-feed-coverage-note"');
    const noteEnd = english.indexOf('</footer>', noteStart) + 9;
    const outsideNote = english.slice(0, noteStart) + english.slice(noteEnd);
    expect(outsideNote).not.toContain('all-clear');
    expect(outsideNote).not.toContain('incomplete or unavailable');
    expect(filesFor(english)).not.toContain('all-clear');
    expect(filesFor(english)).not.toContain('Bounded live preview');
    expect(filesFor(english)).not.toContain('Not every source-language cell');
    const coverageBeforeNote = english.slice(
      english.indexOf('id="workspace-feed-coverage"'),
      english.indexOf('<footer id="workspace-feed-coverage-note"'),
    );
    expect(coverageBeforeNote).not.toContain('all-clear');
    expect(note).toContain('never an all-clear');

    const french = renderAt('?lang=fr', 'fr');
    expect(french).not.toContain('workspace-feed-legend');
    const frNote = noteFor(french);
    expect(frNote).toContain('Aperçu en direct limité');
    expect(frNote).toContain('ne confirme jamais l’absence de changements');
    expect(frNote).toContain('ce n’est pas une confirmation d’absence de nouveautés.');
    const frStart = french.indexOf('<footer id="workspace-feed-coverage-note"');
    const frEnd = french.indexOf('</footer>', frStart) + 9;
    const frOutside = french.slice(0, frStart) + french.slice(frEnd);
    expect(frOutside).not.toContain('confirmation d’absence');
    expect(frOutside).not.toContain('ne confirme jamais');
  });

  it('keeps single-file partial coverage detail inside the coverage note and out of the rail and matrix section', () => {
    const singlePartial = renderAt('', 'en', {
      ...data, files: [alpha], fileCount: 1, filesTruncated: false,
    });
    const note = noteFor(singlePartial);
    expect(note).toContain('Not every source-language cell is checked for this file; this is not an all-clear.');
    expect(note).toContain('never an all-clear');
    const outside = singlePartial.slice(0, singlePartial.indexOf('<footer id="workspace-feed-coverage-note"'))
      + singlePartial.slice(singlePartial.indexOf('</footer>') + 9);
    expect(outside).not.toContain('all-clear');
    expect(outside).not.toContain('Not every source-language cell is checked for this file');
    expect(filesFor(singlePartial)).toContain('Not all source-language cells checked');
    expect(singlePartial.match(/<table class="coverage-matrix">/gu)).toHaveLength(1);
  });

  it('shows a desk-language sort indication and concise source-reported date labels without fabricated update times', () => {
    const english = renderAt('', 'en');
    expect(english).toContain('<p class="workspace-editorial-meta workspace-feed-sort">Newest first · source-reported date</p>');
    const head = english.slice(english.indexOf('class="workspace-feed-stream-head"'), english.indexOf('class="workspace-feed-stream"'));
    expect(head).toContain('Newest first · source-reported date');
    expect(head).toContain('Latest records');
    expect(head).toContain('4 records');
    expect(english).toContain('Last stored check:');
    expect(english).toContain('Source-reported: <time dateTime="2026-12-15">');
    expect(english).not.toContain('Source-reported date');
    const stream = english.slice(english.indexOf('<ul class="workspace-feed-stream"'), english.indexOf('</ul>', english.indexOf('<ul class="workspace-feed-stream"')));
    expect(stream).not.toContain('Last updated');
    expect(stream).not.toContain('Updated:');
    expect(stream).not.toContain('Last checked');

    const french = renderAt('?lang=fr', 'fr');
    expect(french).toContain('<p class="workspace-editorial-meta workspace-feed-sort">Plus récent d’abord · date déclarée par la source</p>');
    expect(french).toContain('Déclarée par la source : <time');
    expect(french).not.toContain('Date déclarée par la source :');
    expect(french).not.toContain('Dernière mise à jour');
  });

  it('flattens cards with title, source, file, date, excerpt and compact meta first, with no duplicate labels', () => {
    const english = renderAt('', 'en');
    const card = cardFor(english, 'Consultation notice');
    const visible = stripSrOnly(card);
    expect(card).toContain('class="workspace-feed-card-inner"');
    expect(card).toContain('>Gazette<');
    expect(card).toContain('>Clean electricity<');
    expect(card).toContain('Consultation notice');
    expect(card).toContain('Source-reported:');
    expect(card).toContain('Deadline');
    expect(card).toContain('Official source');
    expect(card).toContain('href="https://gazette.example/notice"');
    expect(card).toContain('Why it matched:');
    expect(card).not.toContain('Why this matched');
    expect(card).not.toContain('Why matched');
    expect(card).not.toContain('Policy file:');
    expect(card).not.toContain('Source family');
    expect(card).not.toContain('Source language');
    expect(card).not.toContain('No official source link provided');
    expect(card).not.toContain('workspace-feed-file-pill');
    expect(card).not.toContain('workspace-feed-excerpt-label');
    expect(card).not.toContain('workspace-feed-source-icon');
    expect(card).not.toContain('workspace-feed-source-identity');
    expect(card).toContain('<details class="workspace-feed-card-more">');
    expect(card).toContain('<summary>More details</summary>');
    expect(card.indexOf('<summary>More details</summary>')).toBeLessThan(card.indexOf('>Copy citation</button>'));
    expect(card).toContain('Consultation notice</p>');
    expect(visible).not.toContain('EXCERPT FROM SOURCE');

    const excerptCard = cardFor(english, 'Saved provision');
    expect(excerptCard).toContain('<figure class="workspace-feed-card-excerpt" aria-label="Excerpt from source">');
    expect(excerptCard).toContain('<blockquote lang="en"><p>Honest server excerpt.</p></blockquote>');
    expect(stripSrOnly(excerptCard)).not.toContain('>Excerpt from source<');
    expect(stripSrOnly(excerptCard)).not.toContain('EXCERPT FROM SOURCE');
    expect(stripSrOnly(excerptCard)).toContain('No official link');
    expect(excerptCard).not.toContain('No official source link provided');
    expect(excerptCard).toContain('<span class="workspace-feed-indicator" data-kind="tracked">Tracked</span>');
    expect(stripSrOnly(excerptCard)).not.toContain('Saved in file');

    const metadataCard = cardFor(english, longHansardTitle);
    expect(metadataCard).toContain(longHansardTitle);
    expect(metadataCard).not.toContain('Excerpt from source');
    expect(metadataCard).not.toContain('Honest server excerpt.');
    expect(english).not.toContain('FORBIDDEN METADATA EXCERPT');
    expect(english).not.toContain('FORBIDDEN CONSULTATION EXCERPT');

    const rightsCard = cardFor(english, 'Accessibility consultation');
    expect(rightsCard).toContain('Rights notice');
    expect(rightsCard).toContain('Open Government Licence – Canada');
    expect(rightsCard).toContain('Employment and Social Development Canada');
    expect(rightsCard).toContain('<details class="workspace-feed-card-more">');
    expect(rightsCard.indexOf('<details class="workspace-feed-card-more">')).toBeLessThan(rightsCard.indexOf('Rights notice'));
  });

  it('uses one primary action per card and demotes citation and flags to quieter tertiary controls', async () => {
    const html = await renderDataFeed('?lang=en&file=alpha', {
      language: 'en', flagsEnabled: true, readerEnabled: true, canWrite: true, canBrief: true,
    });
    const proofCard = cardFor(html, 'Accessibility consultation');
    expect(proofCard.match(/workspace-feed-button-primary/gu)).toHaveLength(1);
    expect(proofCard).toContain('class="workspace-feed-button workspace-feed-button-primary"');
    expect(proofCard).toContain('aria-label="Open reader: Accessibility consultation"');
    expect(proofCard).toContain('class="workspace-feed-button workspace-feed-button-quiet"');
    expect(proofCard).toContain('>Copy citation</button>');
    expect(proofCard.indexOf('<details class="workspace-feed-card-more">')).toBeLessThan(proofCard.indexOf('>Copy citation</button>'));
    const actionRow = proofCard.slice(proofCard.indexOf('class="workspace-feed-row-actions"'));
    expect(actionRow).not.toContain('>Copy citation</button>');
    expect(proofCard).toContain('<details class="workspace-feed-flag-details">');
    expect(proofCard).toContain('name="intent" value="save-source-evidence"');
    expect(proofCard).toContain('name="intent" value="add-source-to-brief"');
    const metaCard = cardFor(html, 'Consultation notice');
    expect(metaCard).toContain('aria-pressed="true"');
    expect(metaCard.match(/workspace-feed-button-primary/gu)).toHaveLength(1);
    expect(metaCard).toContain('class="workspace-feed-button workspace-feed-button-quiet"');
    expect(proofCard.match(/workspace-feed-button workspace-feed-button-primary/gu)).toHaveLength(1);
  });

  it('keeps evidence actions, flags, dismiss reasons, undo boundaries and D-08 metadata-only reader intact', async () => {
    const html = await renderDataFeed('?lang=en&file=alpha', {
      language: 'en', flagsEnabled: true, readerEnabled: true, canWrite: true, canBrief: true,
    });
    for (const text of [
      'Save to file', 'Add to brief', 'Open reader', 'Copy citation', 'Flag', 'Dismiss', 'Reason',
      'Off topic', 'Term ambiguity', 'Wrong subject', 'Priority', 'Review', 'Follow-up', 'Irrelevant',
      'Rights notice', 'Open Government Licence – Canada', CONSULTATION_DATASET_URL,
    ]) expect(html).toContain(text);
    for (const name of ['save-source-evidence', 'add-source-to-brief', 'flag', 'unflag', 'dismiss']) {
      expect(html).toContain('name="intent" value="' + name + '"');
    }
    expect(html).toContain('name="proof" value="fixture-proof-consultation"');
    expect(html).toContain('name="sourceKey" value="fixture-source-consultation"');
    expect(html).toContain('name="reason"');
    expect(html).toContain('role="group" aria-label="Actions for Accessibility consultation"');
    expect(html).toContain('workspace-feed-readonly');
    expect(html).not.toContain('markRead');
    expect(html).not.toContain('review-file');

    const readerHtml = await renderDataFeed('?lang=en&reader=' + encodeURIComponent('consultation:proof:en'), {
      language: 'en', readerEnabled: true, canWrite: true, canBrief: true,
    });
    const dialog = readerHtml.slice(readerHtml.indexOf('<dialog'));
    expect(dialog).toContain('Metadata only');
    expect(dialog).toContain(CONSULTATION_DATASET_URL);
    expect(dialog).not.toContain('policy-reader-body');
    expect(dialog).not.toContain('FORBIDDEN CONSULTATION EXCERPT');
    expect(dialog).toContain('Save to file');
    expect(dialog).toContain('Add to brief');
    expect(dialog).toContain('Official source (external)');
    expect(dialog).toContain('Open Government Licence – Canada');
  });

  it('keeps the files list quiet and compact while preserving the full coverage matrices', () => {
    const english = renderAt('', 'en');
    const files = filesFor(english);
    expect(files.match(/class="workspace-feed-file-card"/gu)).toHaveLength(2);
    expect(files.match(/class="workspace-feed-file-link"/gu)).toHaveLength(2);
    expect(files).toContain('Clean electricity');
    expect(files).toContain('Housing');
    expect(files.match(/data-state="partial">Partial<\/span>/gu)).toHaveLength(1);
    expect(files.match(/data-state="unavailable">Unavailable<\/span>/gu)).toHaveLength(1);
    expect(files).toContain('Last check:');
    expect(files).toContain('4 records');
    expect(files).toContain('<details class="workspace-feed-file-more">');
    expect(files).toContain('<summary>File details</summary>');
    expect(files).toContain('Not all source-language cells checked');
    expect(files).toContain('French not monitored');
    expect(files).toContain('Monitored languages: English');
    expect(files).toContain('2 records hidden by file exclusions · 1 dismissed record hidden');
    expect(files).toContain('More records exist in this file than are shown here.');
    expect(files).toContain('This file’s feed could not be loaded');
    expect(files).toContain('View full coverage and matrices');
    expect(files).toContain('class="workspace-feed-coverage-link" href="#workspace-feed-coverage"');
    expect(files).not.toContain('coverage-matrix');
    expect(files).not.toContain('workspace-feed-pill');

    const coverage = coverageFor(english);
    expect(coverage).toContain('Coverage and availability');
    expect(coverage).toContain('Source coverage summary');
    expect(coverage).toContain('Preview assembled:');
    expect(coverage.match(/<table class="coverage-matrix">/gu)).toHaveLength(2);
    expect(coverage).toContain('<caption>Source and language coverage: Clean electricity</caption>');
    expect(coverage).toContain('<caption>Source and language coverage: Housing</caption>');
    expect(coverage.match(/<th scope="row">/gu)).toHaveLength(22);
    expect(coverage.match(/<td data-state=/gu)).toHaveLength(44);
    expect(coverage).toContain('Producer did not report this language');
    expect(coverage).toContain('Storage unavailable');
    expect(coverage).toContain('role="note"');
  });

  it('renders transient preview-unavailable observations honestly near affected files in EN and FR', () => {
    const previewPartialFile: WorkspaceFeedFile = {
      ...alpha, rowCount: 1, truncated: false,
      observation: {
        ...observation, outcome: 'partial', lastSuccessAt: '2026-12-15T10:00:00Z',
        attemptedAt: '2026-12-17T10:00:00Z', previewUnavailable: true,
      },
      checkedAt: '2026-12-15T10:00:00Z',
    };
    const previewSuccessFile: WorkspaceFeedFile = {
      ...alpha, rowCount: 1, truncated: false,
      observation: {
        ...observation, outcome: 'success', lastSuccessAt: '2026-12-15T10:00:00Z',
        attemptedAt: '2026-12-17T10:00:00Z', previewUnavailable: true,
      },
      checkedAt: '2026-12-15T10:00:00Z',
    };
    const previewUnknownFile: WorkspaceFeedFile = {
      ...alpha, rowCount: 0, truncated: false,
      coverage: [],
      observation: {
        ...observation, outcome: 'unknown', lastSuccessAt: null,
        attemptedAt: '2026-12-17T10:00:00Z', previewUnavailable: true,
      },
      checkedAt: null,
    };
    const single = (file: WorkspaceFeedFile): WorkspaceFeedResult => ({
      ...data, files: [file], rows: [], fileCount: 1, filesTruncated: false, totalRowCount: 0, rowsTruncated: false,
    });

    const enPartial = renderAt('', 'en', single(previewPartialFile));
    const enFiles = filesFor(enPartial);
    expect(enFiles).toContain('data-preview-unavailable="true"');
    expect(enFiles).toContain('role="status"');
    expect(enFiles).toContain('data-state="preview-unavailable">Preview unavailable</span>');
    expect(enFiles).toContain('— last check: Partial at');
    expect(enFiles).toContain('1 record');
    expect(enFiles).not.toContain('Last check:');
    expect(enFiles).not.toContain('data-state="success">Checked</span>');
    expect(noteFor(enPartial)).toContain('Not every source-language cell is checked for this file; this is not an all-clear.');
    expect(noteFor(enPartial)).toContain('never an all-clear');

    const enSuccess = renderAt('', 'en', single(previewSuccessFile));
    const enSuccessFiles = filesFor(enSuccess);
    expect(enSuccessFiles).toContain('data-state="preview-unavailable">Preview unavailable</span>');
    expect(enSuccessFiles).toContain('— last check: Checked at');
    expect(enSuccessFiles).not.toContain('data-state="success">Checked</span>');

    const enUnknown = renderAt('', 'en', single(previewUnknownFile));
    expect(filesFor(enUnknown)).toContain('Preview unavailable');
    expect(filesFor(enUnknown)).toContain('— no completed check yet; last attempt at');

    const frPartial = renderAt('?lang=fr', 'fr', single(previewPartialFile));
    const frFiles = filesFor(frPartial);
    expect(frFiles).toContain('data-preview-unavailable="true"');
    expect(frFiles).toContain('data-state="preview-unavailable">Aperçu indisponible</span>');
    expect(frFiles).toContain('— dernière vérification : Partiel à');
    expect(frFiles).toContain('<summary>Détails du dossier</summary>');
    expect(frFiles).not.toContain('Dernière vérification :');

    const frUnknown = renderAt('?lang=fr', 'fr', single(previewUnknownFile));
    expect(filesFor(frUnknown)).toContain('Aperçu indisponible');
    expect(filesFor(frUnknown)).toContain('— aucune vérification terminée; dernière tentative à');
  });

  it('keeps loading, truncation, partial, empty and error states honest in both languages', () => {
    const loadingEn = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'en', loading: true }));
    expect(loadingEn).toContain('Checking your authorized files…');
    expect(loadingEn).toContain('aria-busy="true"');
    const loadingFr = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'fr', loading: true }));
    expect(loadingFr).toContain('Vérification de vos dossiers autorisés…');

    const english = renderAt('', 'en');
    expect(english).toContain('Showing 2 of 3 readable policy files');
    expect(english).toContain('Showing the newest 4 of 6 records');
    expect(noteFor(english)).toContain('4 records are shown, but 2 source checks or files are incomplete or unavailable; this is not an all-clear.');
    const french = renderAt('?lang=fr', 'fr');
    expect(french).toContain('Affichage de 2 des 3 dossiers consultables');
    expect(french).toContain('Affichage des 4 documents les plus récents sur 6');
    expect(noteFor(french)).toContain('4 documents sont affichés, mais 2 vérifications de sources ou dossiers sont incomplets ou indisponibles; ce n’est pas une confirmation d’absence de nouveautés.');

    const emptyData: WorkspaceFeedResult = {
      ...data, files: [alpha], rows: [], fileCount: 1, filesTruncated: false, totalRowCount: 0, rowsTruncated: false,
    };
    const empty = renderAt('', 'en', emptyData);
    expect(empty).toContain('Nothing in this bounded preview');
    expect(empty).toContain('not proof that nothing changed');
    expect(empty).toContain('Coverage and availability');
    const emptyFr = renderAt('?lang=fr', 'fr', emptyData);
    expect(emptyFr).toContain('Rien dans cet aperçu limité');
    expect(emptyFr).toContain('cela ne prouve pas que rien n’a changé');

    const failed = renderAt('', 'en', {
      ...data, files: [beta], rows: [], fileCount: 1, filesTruncated: false, totalRowCount: 0, rowsTruncated: false,
    });
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Feed unavailable');
    expect(failed).toContain('Try again');
    expect(failed).not.toContain('workspace-feed-coverage-note');
  });

  it('keeps EN/FR copy parity, desk language and no banned all-clear, legal or hosted claims', () => {
    expect(copyShape(workspaceFeedCopy.fr)).toEqual(copyShape(workspaceFeedCopy.en));
    expect(workspaceFeedCopy.en.sortIndication).toBe('Newest first · source-reported date');
    expect(workspaceFeedCopy.fr.sortIndication).toBe('Plus récent d’abord · date déclarée par la source');
    expect(workspaceFeedCopy.en.whyLabel).toBe('Why it matched');
    expect(workspaceFeedCopy.fr.whyLabel).toBe('Pourquoi cela correspond');
    expect(workspaceFeedCopy.en.noOfficialSource).toBe('No official link');
    expect(workspaceFeedCopy.fr.noOfficialSource).toBe('Aucun lien officiel');
    expect(workspaceFeedCopy.en.sourceDate).toBe('Source-reported');
    expect(workspaceFeedCopy.fr.sourceDate).toBe('Déclarée par la source');
    expect(workspaceFeedCopy.en.previewUnavailable).toBe('Preview unavailable');
    expect(workspaceFeedCopy.fr.previewUnavailable).toBe('Aperçu indisponible');
    expect(workspaceFeedCopy.en.moreDetails).toBe('More details');
    expect(workspaceFeedCopy.fr.moreDetails).toBe('Plus de détails');
    expect(workspaceFeedCopy.en.fileDetails).toBe('File details');
    expect(workspaceFeedCopy.fr.fileDetails).toBe('Détails du dossier');
    expect(workspaceFeedCopy.en.boundary).toContain('never an all-clear');
    expect(workspaceFeedCopy.fr.boundary).toContain('ne confirme jamais l’absence de changements');
    expect('sourceFamily' in workspaceFeedCopy.en).toBe(false);
    expect('languageLabel' in workspaceFeedCopy.en).toBe(false);
    expect('whyLabelShort' in workspaceFeedCopy.en).toBe(false);
    expect('noOfficialSourceShort' in workspaceFeedCopy.en).toBe(false);
    expect('legendTitle' in workspaceFeedCopy.en).toBe(false);
    expect('sourceChipsLabel' in workspaceFeedCopy.en).toBe(false);
    expect('allUpdates' in workspaceFeedCopy.en).toBe(false);
    expect('railCoverageSummary' in workspaceFeedCopy.en).toBe(false);

    const allStrings = [...copyStrings(workspaceFeedCopy.en), ...copyStrings(workspaceFeedCopy.fr)];
    for (const text of allStrings) {
      expect(text).not.toMatch(/\bguaranteed?\b|\bfully covered\b|\bcomplete coverage\b|\bhosted\b|\blegal advice\b|\bcertified\b|\ball clear\b/iu);
      for (const match of text.matchAll(/all-clear/giu)) {
        const context = text.slice(Math.max(0, match.index - 20), match.index + match[0].length);
        expect(context).toMatch(/never an all-clear|not an all-clear/u);
      }
    }
    const english = renderAt('', 'en');
    expect(english).not.toContain('Source family');
    expect(english).not.toContain('Why this matched');
    expect(english).not.toContain('Why matched');
    expect(english).not.toContain('No official source link provided');
    expect(english).not.toContain('Source-reported date');
    expect(english).not.toContain('Partial check');
    for (const banned of ['guaranteed', 'fully covered', 'all clear', 'hosted', 'legal advice', 'certified']) {
      expect(english.toLowerCase()).not.toContain(banned);
    }
  });

  it('keeps CSS flat, quiet, hierarchy-aware, keyboard-accessible, 44px-targeted and 320px safe', () => {
    const css = readFileSync(new URL('../services/home/app/workspace-feed.css', import.meta.url), 'utf8');
    expect(cssRule(css, '.workspace-feed-coverage-note')).toContain('min-inline-size: 0');
    expect(cssRule(css, '.workspace-feed-coverage-note')).toContain('overflow-wrap: anywhere');
    expect(cssRule(css, '.workspace-feed-card-excerpt')).not.toContain('background: var');
    expect(cssRule(css, '.workspace-feed-card-excerpt')).not.toContain('background: color');
    expect(cssRule(css, '.workspace-feed-card-excerpt')).not.toContain('border-inline-start');
    expect(cssRule(css, '.workspace-feed-card-excerpt')).not.toContain('border: 1px');
    expect(cssRule(css, '.workspace-feed-card-excerpt')).not.toContain('text-transform');
    expect(cssRule(css, '.workspace-feed-header')).not.toContain('background:');
    expect(cssRule(css, '.workspace-feed-header')).not.toContain('border: 1px');
    expect(cssRule(css, '.workspace-feed-header')).not.toContain('border-radius');
    expect(cssRule(css, '.workspace-feed-card-inner')).not.toContain('border: 1px');
    expect(cssRule(css, '.workspace-feed-card-inner')).not.toContain('background:');
    expect(cssRule(css, '.workspace-feed-stream')).toContain('border-block-start: 1px solid var(--border)');
    expect(cssRule(css, '.workspace-feed-card')).toContain('border-block-end: 1px solid var(--border)');
    expect(cssRule(css, '.workspace-feed-indicator')).not.toContain('border-radius:');
    expect(cssRule(css, '.workspace-feed-indicator')).not.toContain('background: var');
    expect(cssRule(css, '.workspace-feed-indicator')).not.toContain('background: color');
    expect(cssRule(css, '.workspace-feed-why')).not.toContain('background:');
    expect(cssRule(css, '.workspace-feed-why')).not.toContain('border-inline-start:');
    expect(cssRule(css, '.workspace-feed-files')).not.toContain('border: 1px');
    expect(cssRule(css, '.workspace-feed-files')).not.toContain('background:');
    expect(cssRule(css, '.workspace-feed-coverage')).not.toContain('border: 1px');
    expect(cssRule(css, '.workspace-feed-coverage')).not.toContain('background:');
    expect(cssRule(css, '.workspace-feed-file-card')).not.toContain('border: 1px');
    expect(cssRule(css, '.workspace-feed-file-card')).not.toContain('background: var(--card)');
    expect(cssRule(css, '.workspace-feed-card-title')).toContain('font-size: clamp(');
    expect(cssRule(css, '.workspace-feed-button-primary')).toContain('background: var(--primary)');
    expect(cssRule(css, '.workspace-feed-button-primary')).toContain('color: var(--primary-foreground)');
    expect(cssRule(css, '.workspace-feed-button-quiet')).toContain('border-color: transparent');
    expect(css).not.toContain('line-clamp');
    expect(css).not.toContain('text-overflow: ellipsis');
    expect(css).not.toContain('workspace-feed-excerpt-label');
    expect(cssRule(css, '.workspace-feed-coverage-note').length).toBeGreaterThan(0);
    expect(css).not.toContain('.workspace-feed-legend');
    expect(css).not.toContain('.workspace-feed-hero');
    expect(css).not.toContain('.workspace-feed-chip');
    expect(css).not.toContain('.workspace-feed-rail');
    expect(css).not.toContain('.workspace-feed-layout');
    expect(css).not.toContain('.workspace-feed-toolbar');
    expect(css).not.toContain('position: sticky');

    for (const selector of [
      '.workspace-feed-filters-disclosure > summary', '.workspace-feed-files-links a', '.workspace-feed-file-link',
      '.workspace-feed-coverage-link', '.workspace-feed-card-official a', '.workspace-feed-card a',
      '.workspace-feed-card-more > summary', '.workspace-feed-file-more > summary',
      '.workspace-feed-row-open', '.workspace-feed-button', '.workspace-feed-undo-button',
      '.workspace-feed-flag-details > summary', '.workspace-feed-flag-option', '.workspace-feed-dismiss-reason',
    ]) {
      const rule = cssRule(css, selector);
      expect(rule, selector).toContain('min-block-size: 2.75rem');
    }
    for (const selector of [
      '.workspace-feed-files-links a:focus-visible', '.workspace-feed-file-link:focus-visible',
      '.workspace-feed-file-more > summary:focus-visible',
      '.workspace-feed-coverage-link:focus-visible', '.workspace-feed-coverage-file a:focus-visible',
      '.workspace-feed-filters-disclosure > summary:focus-visible',
      '.workspace-feed-card-more > summary:focus-visible', '.workspace-feed-row-open:focus-visible',
      '.workspace-feed-button:focus-visible', '.workspace-feed-flag-details > summary:focus-visible',
    ]) expect(css).toContain(selector);
    expect(css).toContain('outline: 2px solid var(--ring)');
    expect(css).toContain('@container workspace-main (inline-size >= 44rem)');
    expect(css).not.toContain('@container workspace-main (inline-size >= 52rem)');
    expect(css).toContain('@media (max-width: 24rem)');
    expect(cssRule(css, '.workspace-feed-card')).toContain('overflow-wrap: anywhere');
    for (const state of [
      "data-state='checked'", "data-state='not-configured'", "data-state='not-connected'",
      "data-state='not-retained'", "data-state='not-checked'", "data-state='mixed'",
      "data-state='preview-unavailable'",
    ]) expect(css).toContain(state);
  });
});
