import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, MemoryRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import {
  buildFeedWeekChange, feedCoverageMatrixAllClear, feedCoverageMatrixCells, feedCoverageMatrixStates,
  feedCoverageReasonCodes, feedSourceKeys,
  type FeedCoverage, type FeedCoverageMatrixState, type FeedRecord,
} from '../src/web/policy-file-feed';
import {
  workspaceFeedSourceStates,
  type WorkspaceFeedFile, type WorkspaceFeedResult, type WorkspaceFeedRow,
} from '../src/web/workspace-feed';
import {
  copy as feedCopy, coverageMatrixAllClear, coverageMatrixCells, coverageMatrixCopy, coverageMatrixRows, formatDate,
} from '../services/home/app/policy-file-feed-copy';
import { workspaceFeedCopy } from '../services/home/app/workspace-feed-copy';
import type { ReaderRecord } from '../src/web/policy-reader';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { buildReader, CoverageMatrix, PolicyFileFeed } from '../services/home/app/policy-file-feed';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceFeedView } from '../services/home/app/workspace-feed-page';

const rawNote = 'RAW_OPERATOR_NOTE_do_not_render SELECT secret FROM audit_log';

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

function workspaceFile(overrides: Partial<WorkspaceFeedFile> = {}): WorkspaceFeedFile {
  return {
    id: 'alpha', title: 'Clean electricity', state: 'available', hasCriteria: true,
    coverage: [], observation: {
      outcome: 'success', attemptedAt: '2026-12-16T12:00:00Z', lastSuccessAt: '2026-12-16T12:00:00Z',
      coverageThrough: '2026-12-15', latestDocumentAt: '2026-12-15', monitoredLanguages: ['en', 'fr'],
    },
    checkedAt: '2026-12-16T12:00:00Z', rowCount: 0, truncated: false, hiddenExclusionCount: 0, dismissedCount: 0,
    ...overrides,
  };
}

function workspaceRow(overrides: Partial<WorkspaceFeedRow> = {}): WorkspaceFeedRow {
  return {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'record:1', source: 'gazette', kind: 'notice',
    title: 'Consultation notice',
    meta: { type: 'Notice', date: '2026-12-15', dateISO: '2026-12-15', language: 'fr' },
    officialUrl: 'https://gazette.example/notice', matchReasons: ['term'], flags: [], dismissed: false,
    saved: false, tracked: false, ...overrides,
  };
}

function workspaceData(overrides: Partial<WorkspaceFeedResult> = {}): WorkspaceFeedResult {
  const files = overrides.files ?? [workspaceFile()];
  const rows = overrides.rows ?? [];
  return {
    files, rows, fileCount: files.length, fileLimit: 12, filesTruncated: false,
    rowLimit: 60, totalRowCount: rows.length, rowsTruncated: false,
    language: 'en', generatedAt: '2026-12-17T12:00:00Z', ...overrides,
  };
}

function renderWorkspace(data: WorkspaceFeedResult, language: 'en' | 'fr' = 'en',
  options: { search?: string; flagsEnabled?: boolean; readerEnabled?: boolean; canWrite?: boolean; canBrief?: boolean } = {}) {
  return renderToStaticMarkup(createElement(MemoryRouter,
    { initialEntries: [`/workspaces/ws/feed${options.search ?? ''}`] },
    createElement(WorkspaceFeedView, {
      workspaceId: 'ws', data, language, flagsEnabled: options.flagsEnabled ?? false,
      readerEnabled: options.readerEnabled ?? false, canWrite: options.canWrite ?? false, canBrief: options.canBrief ?? false,
    })));
}

async function renderStatic(pathname: string, search: string, element: ReactElement) {
  const handler = createStaticHandler([{ path: pathname, Component: () => element }]);
  const context = await handler.query(new Request(`https://civicsignal.test${pathname}${search}`));
  if (context instanceof Response) throw new Error('Expected static route context');
  return renderToStaticMarkup(createElement(StaticRouterProvider, {
    router: createStaticRouter(handler.dataRoutes, context), context, hydrate: false,
  }));
}

async function renderWorkspaceStatic(data: WorkspaceFeedResult, language: 'en' | 'fr' = 'en',
  options: { search?: string; flagsEnabled?: boolean; readerEnabled?: boolean; canWrite?: boolean; canBrief?: boolean } = {}) {
  return renderStatic('/workspaces/ws/feed', options.search ?? '', createElement(WorkspaceFeedView, {
    workspaceId: 'ws', data, language, flagsEnabled: options.flagsEnabled ?? false,
    readerEnabled: options.readerEnabled ?? false, canWrite: options.canWrite ?? false, canBrief: options.canBrief ?? false,
  }));
}

function fullCheckedCoverage(): FeedCoverage[] {
  return feedSourceKeys.map(source => ({
    source, state: 'covered' as const, note: rawNote,
    languages: {
      en: { state: 'checked' as const, reason: 'configured-checked' as const, coverageThrough: '2026-12-15', runComplete: true },
      fr: { state: 'checked' as const, reason: 'configured-checked' as const, coverageThrough: '2026-12-15', runComplete: true },
    },
  }));
}

const gazetteRecord: FeedRecord = {
  recordKey: 'gazette:1', source: 'gazette', kind: 'notice', title: 'Gazette notice',
  meta: { type: 'Notice', language: 'en', date: '2026-12-15', officialUrl: 'https://gazette.example/1' },
  matchReasons: ['term'], hiddenExclusionCount: 0, flags: [], saved: false, tracked: false,
  reader: { path: '?reader=gazette%3A1', contentState: 'metadata-only' },
};

async function renderFileFeed(coverage: FeedCoverage[], options: {
  language?: 'en' | 'fr'; rows?: FeedRecord[]; search?: string; readerEnabled?: boolean;
} = {}) {
  const language = options.language ?? 'en';
  const rows = options.rows ?? [];
  const feed = {
    rows, coverage, hiddenExclusionCount: 0, hasCriteria: true, comingUpKeys: [], dismissals: [],
    checkedAt: '2026-12-16T12:00:00Z', weekChange: buildFeedWeekChange(rows, coverage),
  };
  return renderStatic('/workspaces/ws/files/alpha', options.search ?? '', createElement(PolicyFileFeed, {
    feed, criteria: { question: '', termEn: 'clean', termFr: 'propre' }, language,
    flagsEnabled: false, readerEnabled: options.readerEnabled ?? false, setupHref: '/setup',
    canWrite: false, canBrief: false, briefReady: true,
  }));
}

describe('coverage matrix copy parity and closed vocabularies', () => {
  it('provides EN and FR labels for every closed state and reason code with parity', () => {
    expect(Object.keys(coverageMatrixCopy.en.states).sort()).toEqual([...feedCoverageMatrixStates].sort());
    expect(Object.keys(coverageMatrixCopy.fr.states).sort()).toEqual([...feedCoverageMatrixStates].sort());
    expect(Object.keys(coverageMatrixCopy.en.reasons).sort()).toEqual([...feedCoverageReasonCodes].sort());
    expect(Object.keys(coverageMatrixCopy.fr.reasons).sort()).toEqual([...feedCoverageReasonCodes].sort());
    for (const state of feedCoverageMatrixStates) {
      expect(coverageMatrixCopy.en.states[state].trim()).not.toBe('');
      expect(coverageMatrixCopy.fr.states[state].trim()).not.toBe('');
    }
    for (const reason of feedCoverageReasonCodes) {
      expect(coverageMatrixCopy.en.reasons[reason].trim()).not.toBe('');
      expect(coverageMatrixCopy.fr.reasons[reason].trim()).not.toBe('');
    }
    expect(coverageMatrixCopy.en.states).toEqual({
      checked: 'Checked', partial: 'Partial', failed: 'Failed', unavailable: 'Unavailable',
      'not-checked': 'Not checked', 'not-configured': 'Not configured', 'not-connected': 'Not connected',
      'not-retained': 'Not retained', unknown: 'Unknown',
    });
    expect(coverageMatrixCopy.fr.states).toEqual({
      checked: 'Vérifié', partial: 'Partiel', failed: 'Échec', unavailable: 'Indisponible',
      'not-checked': 'Non vérifié', 'not-configured': 'Non configuré', 'not-connected': 'Non connecté',
      'not-retained': 'Non conservé', unknown: 'Inconnu',
    });
    expect(Object.keys(coverageMatrixCopy.en.reasons)).toHaveLength(13);
    expect(Object.keys(coverageMatrixCopy.fr.reasons)).toHaveLength(13);
    expect(copyShape(feedCopy.fr)).toEqual(copyShape(feedCopy.en));
    expect(copyShape(workspaceFeedCopy.fr)).toEqual(copyShape(workspaceFeedCopy.en));
    expect(workspaceFeedCopy.en.coverageMatrix).toBe(coverageMatrixCopy.en);
    expect(workspaceFeedCopy.fr.coverageMatrix).toBe(coverageMatrixCopy.fr);
  });

  it('builds every source row for both languages and treats missing items as unknown', () => {
    const rows = coverageMatrixRows([{ source: 'gazette', state: 'partial', note: rawNote }]);
    expect(rows).toHaveLength(feedSourceKeys.length);
    expect(rows.map(row => row.source)).toEqual([...feedSourceKeys]);
    const gazette = rows.find(row => row.source === 'gazette');
    expect(gazette?.languages.en).toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
    expect(gazette?.languages.fr).toEqual({ state: 'unknown', reason: 'producer-language-not-reported' });
    expect(coverageMatrixCells([{ source: 'gazette', state: 'partial' }])).toHaveLength(feedSourceKeys.length * 2);
    expect(feedCoverageMatrixCells([{ source: 'gazette', state: 'partial' }])).toHaveLength(2);
    expect(coverageMatrixAllClear([])).toBe(false);
    expect(feedCoverageMatrixAllClear([])).toBe(false);
  });
});

describe('coverage matrix table semantics and cells', () => {
  const coverage: FeedCoverage[] = [
    {
      source: 'committee', state: 'covered', note: rawNote,
      languages: {
        en: { state: 'checked', reason: 'configured-checked', coverageThrough: '2026-12-15' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      },
    },
    {
      source: 'hansard', state: 'partial', note: rawNote,
      languages: {
        en: { state: 'not-connected', reason: 'staged-not-connected' },
        fr: { state: 'not-retained', reason: 'no-retained-inventory' },
      },
    },
    {
      source: 'bill', state: 'partial', note: rawNote,
      languages: {
        en: { state: 'not-checked', reason: 'no-observation' },
        fr: { state: 'failed', reason: 'failed-attempt' },
      },
    },
    {
      source: 'gazette', state: 'partial', note: rawNote,
      languages: {
        en: { state: 'partial', reason: 'metadata-only-gaps' },
        fr: { state: 'unavailable', reason: 'storage-unavailable' },
      },
    },
    {
      source: 'note', state: 'covered', note: rawNote,
      languages: {
        en: { state: 'unknown', reason: 'truncated-read' },
        fr: { state: 'unknown', reason: 'unknown' },
      },
    },
    {
      source: 'consultation', state: 'partial', note: rawNote,
      languages: {
        en: { state: 'partial', reason: 'partial-source-window' },
        fr: { state: 'partial', reason: 'preview-disabled' },
      },
    },
  ];

  it.each([
    { language: 'en' as const, source: 'Source', en: 'English', fr: 'French', caption: 'Source and language coverage' },
    { language: 'fr' as const, source: 'Source', en: 'Anglais', fr: 'Français', caption: 'Couverture par source et langue' },
  ])('renders an accessible table with caption, column and row headers and closed labels ($language)', ({ language, source, en, fr, caption }) => {
    const html = renderToStaticMarkup(createElement(CoverageMatrix, { coverage, language }));
    expect(html).toContain('<table class="coverage-matrix">');
    expect(html).toContain(`<caption>${caption}</caption>`);
    expect(html).toContain(`<th scope="col">${source}</th><th scope="col">${en}</th><th scope="col">${fr}</th>`);
    expect(html.match(/<th scope="row">/gu)).toHaveLength(feedSourceKeys.length);
    const matrix = coverageMatrixCopy[language];
    for (const state of feedCoverageMatrixStates) expect(html).toContain(matrix.states[state]);
    for (const reason of feedCoverageReasonCodes) {
      expect(html).toContain(matrix.reasons[reason]);
    }
    expect(html).toContain('data-state="checked" data-tone="success"');
    expect(html).toContain('data-state="partial" data-tone="warning"');
    expect(html).toContain('data-state="failed" data-tone="blocked"');
    expect(html).toContain('data-state="not-configured" data-tone="neutral"');
    expect(html).toContain('data-state="not-connected" data-tone="blocked"');
    expect(html).toContain('data-state="not-retained" data-tone="blocked"');
    expect(html).toContain('data-state="not-checked" data-tone="neutral"');
    expect(html).toContain('data-state="unknown" data-tone="neutral"');
    expect(html).toContain(matrix.states['not-configured']);
    expect(html).toContain(matrix.reasons['missing-language-terms']);
    expect(html).toContain(matrix.states['not-connected']);
    expect(html).toContain(matrix.reasons['staged-not-connected']);
    expect(html).toContain(matrix.states['not-retained']);
    expect(html).toContain(matrix.reasons['no-retained-inventory']);
    expect(html).toContain(matrix.states['not-checked']);
    expect(html).toContain(matrix.reasons['no-observation']);
    expect(html).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
    expect(html).not.toContain('SELECT secret');
  });

  it('renders legacy coverage without language cells as unknown/producer-language-not-reported and never raw notes', () => {
    const html = renderToStaticMarkup(createElement(CoverageMatrix, {
      coverage: [{ source: 'gazette', state: 'partial', note: rawNote }], language: 'en',
    }));
    const gazetteRow = html.slice(html.indexOf('<th scope="row">Gazette</th>'));
    const rowHtml = gazetteRow.slice(0, gazetteRow.indexOf('</tr>'));
    expect(rowHtml.match(/data-state="unknown"/gu)).toHaveLength(2);
    expect(rowHtml.match(/Producer did not report this language/gu)).toHaveLength(2);
    expect(rowHtml).toContain('Unknown');
    expect(html).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });

  it('keeps cell coverage-through dates localized and never uses item state to infer language cells', async () => {
    const html = await renderFileFeed(fullCheckedCoverage());
    expect(html).toContain(`Coverage through ${formatDate('2026-12-15', 'en')}`);
    expect(html).not.toContain('2026-12-15');
    expect(html).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });
});

describe('strict all-clear gating', () => {
  const states = feedCoverageMatrixStates;
  it('is true only when every source-language cell is checked', () => {
    const coverage = fullCheckedCoverage();
    expect(coverageMatrixAllClear(coverage)).toBe(true);
    expect(feedCoverageMatrixAllClear(coverageMatrixCells(coverage))).toBe(true);
    for (const state of states) {
      if (state === 'checked') continue;
      const broken = coverage.map(item => item.source === 'gazette'
        ? { ...item, languages: { en: { state: state as FeedCoverageMatrixState }, fr: item.languages?.fr } }
        : item);
      expect(feedCoverageMatrixAllClear(coverageMatrixCells(broken))).toBe(false);
      expect(coverageMatrixAllClear(broken)).toBe(false);
    }
    const missingLanguage = coverage.map(item => item.source === 'gazette'
      ? { ...item, languages: { en: item.languages?.en } } : item);
    expect(coverageMatrixAllClear(missingLanguage)).toBe(false);
    const missingSource = coverage.filter(item => item.source !== 'gazette');
    expect(coverageMatrixAllClear(missingSource)).toBe(false);
  });

  it('claims all-clear in the file Feed only when every cell is checked', async () => {
    const allChecked = await renderFileFeed(fullCheckedCoverage());
    expect(allChecked).toContain('All 22 source-language cells checked.');
    expect(allChecked).toContain('Nothing new matched yet. We checked 11 sources on');
    expect(allChecked).toContain('<div class="feed-coverage">');
    expect(allChecked).toContain('<table class="coverage-matrix">');
    expect(allChecked).toContain('Source and language coverage');
    expect(allChecked).not.toContain('RAW_OPERATOR_NOTE_do_not_render');

    const partial = fullCheckedCoverage().map(item => item.source === 'gazette'
      ? { ...item, languages: { en: item.languages?.en, fr: { state: 'partial' as const, reason: 'metadata-only-gaps' as const } } }
      : item);
    const notAll = await renderFileFeed(partial);
    expect(notAll).not.toContain('All 22 source-language cells checked.');
    expect(notAll).not.toContain('Nothing new matched yet. We checked');
    expect(notAll).toContain('Not all sources and languages are checked — no all-clear.');
    expect(notAll).toContain('21 of 22 source-language cells checked · 1 partial · 0 other or not checked — not an all-clear.');
    expect(notAll).toContain('Partial');
    expect(notAll).toContain('Metadata only — known gaps');
    expect(notAll).toContain('Coverage shows stored observations per source and language');

    const legacy = await renderFileFeed([{ source: 'evidence', state: 'covered', note: rawNote }]);
    expect(legacy).not.toContain('Nothing new matched yet. We checked');
    expect(legacy).toContain('Producer did not report this language');
    expect(legacy).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });

  it('uses a structured localized gazette coverage note in the reader, never raw operator prose', () => {
    const coverage: FeedCoverage[] = [{
      source: 'gazette', state: 'partial', note: rawNote,
      languages: {
        en: { state: 'checked', reason: 'configured-checked' },
        fr: { state: 'partial', reason: 'metadata-only-gaps' },
      },
    }];
    const en = buildReader(gazetteRecord, 'en', coverage, '2026-12-16T12:00:00Z');
    const enRow = en.metadata.find((row: ReaderRecord['metadata'][number]) => row.label === 'Gazette coverage');
    expect(enRow?.value).toBe('English: Checked (Configured and checked) · French: Partial (Metadata only — known gaps)');
    expect(JSON.stringify(en)).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
    expect(en.notice).toContain('Metadata only');
    const fr = buildReader(gazetteRecord, 'fr', coverage, '2026-12-16T12:00:00Z');
    const frRow = fr.metadata.find((row: ReaderRecord['metadata'][number]) => row.label === 'Couverture de la Gazette');
    expect(frRow?.value).toBe('Anglais: Vérifié (Configuré et vérifié) · Français: Partiel (Métadonnées seulement — lacunes connues)');
    expect(JSON.stringify(fr)).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });

  it('claims all-clear in the cross-file Feed only when every per-file cell is checked', () => {
    const allChecked = workspaceFile({ coverage: fullCheckedCoverage() });
    const clean = renderWorkspace(workspaceData({ files: [allChecked] }));
    expect(clean).toContain('Every source-language cell is checked for this file.');
    expect(clean).not.toContain('Not every source-language cell is checked for this file');
    expect(clean).toContain('22 of 22 source-language cells checked');
    expect(clean).not.toContain('incomplete or unavailable');
    expect(clean).not.toContain('RAW_OPERATOR_NOTE_do_not_render');

    const partialCoverage = fullCheckedCoverage().map(item => item.source === 'hansard'
      ? { ...item, languages: { en: item.languages?.en, fr: { state: 'not-connected' as const, reason: 'staged-not-connected' as const } } }
      : item);
    const partialFile = workspaceFile({ coverage: partialCoverage });
    const partial = renderWorkspace(workspaceData({ files: [partialFile] }));
    expect(partial).not.toContain('Every source-language cell is checked for this file.');
    expect(partial).toContain('Not every source-language cell is checked for this file; this is not an all-clear.');
    expect(partial).toContain('21 of 22 source-language cells checked · 0 partial · 1 other, unavailable or not checked');
    expect(partial).toContain('incomplete or unavailable; this is not an all-clear.');
    expect(partial).toContain('Not connected');
    expect(partial).toContain('Staged — not connected');
    expect(partial).toContain('data-state="not-connected"');

    const legacyFile = workspaceFile({ coverage: [{ source: 'gazette', state: 'partial', note: rawNote }] });
    const legacy = renderWorkspace(workspaceData({ files: [legacyFile] }));
    expect(legacy).toContain('Producer did not report this language');
    expect(legacy).not.toContain('Every source-language cell is checked for this file.');
    expect(legacy).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });

  it('renders unavailable files with explicit unavailable cells and includes them in summary totals', () => {
    const ready = workspaceFile({ id: 'alpha', coverage: fullCheckedCoverage() });
    const unavailable = workspaceFile({
      id: 'beta', title: 'Housing', state: 'unavailable', coverage: [], observation: null, checkedAt: null,
    });
    const en = renderWorkspace(workspaceData({ files: [ready, unavailable] }), 'en');
    expect(en).toContain('2 files in this preview · 22 of 44 source-language cells checked · 0 partial · 22 other, unavailable or not checked · 1 file unavailable');
    expect(en).toContain('This file’s feed could not be loaded. Other files remain available.');
    expect(en).toContain('incomplete or unavailable; this is not an all-clear.');
    const housingStart = en.indexOf('<caption>Source and language coverage: Housing</caption>');
    expect(housingStart).toBeGreaterThan(-1);
    const housingTable = en.slice(housingStart, en.indexOf('</table>', housingStart));
    expect(housingTable.match(/data-state="unavailable" data-tone="blocked"/gu)).toHaveLength(22);
    expect(housingTable.match(/Storage unavailable/gu)).toHaveLength(22);
    expect(housingTable).not.toContain('Producer did not report this language');
    expect(housingTable).not.toContain('Checked');
    expect(en).not.toContain('Producer did not report this language');

    const fr = renderWorkspace(workspaceData({ files: [ready, unavailable] }), 'fr');
    expect(fr).toContain('2 dossiers dans cet aperçu · 22 sur 44 cellules source-langue vérifiées · 0 partielles · 22 autres, indisponibles ou non vérifiées · 1 dossier indisponible');
    const frStart = fr.indexOf('<caption>Couverture par source et langue : Housing</caption>');
    expect(frStart).toBeGreaterThan(-1);
    const frTable = fr.slice(frStart, fr.indexOf('</table>', frStart));
    expect(frTable.match(/data-state="unavailable" data-tone="blocked"/gu)).toHaveLength(22);
    expect(frTable.match(/Stockage indisponible/gu)).toHaveLength(22);
  });
});

describe('cross-file source summary, row badges and matrix rendering', () => {
  it('reports mixed and unavailable source summaries conservatively without strongest-state masking', () => {
    const coveredGazette = workspaceFile({ id: 'alpha', coverage: [{ source: 'gazette', state: 'covered' }] });
    const partialGazette = workspaceFile({ id: 'beta', coverage: [{ source: 'gazette', state: 'partial' }] });
    const states = workspaceFeedSourceStates([coveredGazette, partialGazette]);
    expect(states.get('gazette')).toBe('mixed');
    expect(states.get('hansard')).toBe('unavailable');
    const html = renderWorkspace(workspaceData({ files: [coveredGazette, partialGazette] }), 'en');
    expect(html).toContain('Gazette · Mixed');
    expect(html).not.toContain('Gazette · Covered');
    expect(html).toContain('Hansard · Unavailable');
    const french = renderWorkspace(workspaceData({ files: [coveredGazette, partialGazette] }), 'fr');
    expect(french).toContain('Gazette · Mixte');
    expect(workspaceFeedCopy.en.sourceStates.mixed).toBe('Mixed');
    expect(workspaceFeedCopy.fr.sourceStates.mixed).toBe('Mixte');
  });

  it('renders per-file matrices with captions in both feeds and keeps raw notes out of cells', async () => {
    const coverage = fullCheckedCoverage().map(item => item.source === 'gazette'
      ? { ...item, languages: { en: item.languages?.en, fr: { state: 'not-configured' as const, reason: 'missing-language-terms' as const } } }
      : item);
    const file = workspaceFile({ coverage, rowCount: 1 });
    const rows = [workspaceRow()];
    const data = workspaceData({ files: [file], rows, totalRowCount: rows.length });
    const en = renderWorkspace(data, 'en');
    expect(en).toContain('<table class="coverage-matrix">');
    expect(en).toContain('<caption>Source and language coverage: Clean electricity</caption>');
    expect(en).toContain('Not configured');
    expect(en).toContain('Missing terms for this language');
    expect(en).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
    const fr = renderWorkspace(data, 'fr');
    expect(fr).toContain('<caption>Couverture par source et langue : Clean electricity</caption>');
    expect(fr).toContain('Non configuré');
    expect(fr).toContain('Termes manquants pour cette langue');

    const fileFeed = await renderFileFeed(coverage, { rows: [gazetteRecord], readerEnabled: true });
    expect(fileFeed).toContain('<table class="coverage-matrix">');
    expect(fileFeed).toContain('<caption>Source and language coverage</caption>');
    expect(fileFeed).toContain('Not configured');
    expect(fileFeed).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });

  it('derives row badges from the row source-language cell and hides only checked cells', () => {
    const coverage = fullCheckedCoverage().map(item => {
      if (item.source === 'gazette') {
        return { ...item, languages: {
          en: item.languages?.en,
          fr: { state: 'partial' as const, reason: 'metadata-only-gaps' as const },
        } };
      }
      if (item.source === 'note') {
        return { ...item, languages: { en: { state: 'not-retained' as const, reason: 'no-retained-inventory' as const }, fr: item.languages?.fr } };
      }
      return item;
    });
    const rows: WorkspaceFeedRow[] = [
      workspaceRow({ recordKey: 'gazette:fr', source: 'gazette', meta: { type: 'Notice', language: 'fr' } }),
      workspaceRow({ recordKey: 'evidence:en', source: 'evidence', title: 'Saved provision', meta: { type: 'Provision', language: 'en' } }),
      workspaceRow({ recordKey: 'note:unknown', source: 'note', title: 'Unknown language note', meta: { type: 'Note' } }),
    ];
    const html = renderWorkspace(workspaceData({
      files: [workspaceFile({ coverage, rowCount: rows.length })], rows, totalRowCount: rows.length,
    }), 'en');
    const first = html.slice(html.indexOf('Consultation notice</a>'), html.indexOf('Saved provision'));
    expect(first).toContain('data-state="partial">Partial</span>');
    expect(first).not.toContain('data-state="checked"');
    const second = html.slice(html.indexOf('Saved provision</a>'), html.indexOf('Unknown language note'));
    expect(second).not.toContain('workspace-feed-state');
    const third = html.slice(html.indexOf('Unknown language note</a>'));
    expect(third).toContain('Language not stated');
    expect(third).toContain('data-state="unknown">Unknown</span>');
  });
});

describe('bounded feed, filters, actions and reader remain intact with the matrix', () => {
  it('keeps filters, bounded preview notices, proof-gated actions and the in-place reader', async () => {
    const coverage = fullCheckedCoverage();
    const proofRow = workspaceRow({
      recordKey: 'bill:1:en', source: 'bill', kind: 'bill', title: 'Wetlands Act',
      meta: { type: 'Bill', dateISO: '2026-12-01', date: '2026-12-01', language: 'en' },
      officialUrl: 'https://parl.example/bill', matchReasons: ['term'], evidenceProof: 'proof-1',
      sourceKey: 'source-1', readerContentState: 'metadata-only',
      bill: { session: '45-1', key: 'c-42', legisInfoId: 42, status: 'Under consideration', firstReadingDate: '2026-12-01' },
    });
    const data = workspaceData({
      files: [workspaceFile({ coverage, rowCount: 1, truncated: true })],
      rows: [proofRow], totalRowCount: 2, rowsTruncated: true, filesTruncated: true, fileCount: 2,
    });
    const html = await renderWorkspaceStatic(data, 'en', {
      search: '?reader=' + encodeURIComponent('bill:1:en'), flagsEnabled: true, readerEnabled: true,
      canWrite: true, canBrief: true,
    });
    expect(html).toContain('role="search"');
    expect(html).toContain('Showing the newest 1 of 2 records');
    expect(html).toContain('Showing 1 of 2 readable policy files');
    expect(html).toContain('More records exist in this file than are shown here.');
    expect(html).toContain('name="intent" value="save-source-evidence"');
    expect(html).toContain('name="intent" value="add-source-to-brief"');
    expect(html).toContain('name="proof" value="proof-1"');
    expect(html).toContain('<dialog');
    expect(html).toContain('policy-reader-title');
    expect(html).toContain('<table class="coverage-matrix">');
  });

  it('keeps file-feed filters, sort options, reader and matrix visible together', async () => {
    const coverage = fullCheckedCoverage();
    const feed = await renderFileFeed(coverage, { rows: [gazetteRecord], search: '?type=gazette&reader=' + encodeURIComponent('gazette:1'), readerEnabled: true });
    expect(feed).toContain('id="feed-type"');
    expect(feed).toContain('class="feed-filters"');
    expect(feed).toContain('id="feed-passing"');
    expect(feed).toContain('class="feed-row-open"');
    expect(feed).toContain('<dialog');
    expect(feed).toContain('Gazette coverage');
    expect(feed).toContain('<table class="coverage-matrix">');
    expect(feed).not.toContain('RAW_OPERATOR_NOTE_do_not_render');
  });
});

function cssRule(source: string, selector: string): string {
  let start = source.indexOf(selector);
  while (start >= 0) {
    let before = start - 1;
    while (before >= 0 && (source[before] === ' ' || source[before] === '\t')) before -= 1;
    if (before < 0 || source[before] === '\n') break;
    start = source.indexOf(selector, start + selector.length);
  }
  if (start < 0) throw new Error(`missing selector ${selector}`);
  const open = source.indexOf('{', start + selector.length);
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] !== '}') continue;
    depth -= 1;
    if (depth === 0) return source.slice(open + 1, index);
  }
  throw new Error(`unterminated rule ${selector}`);
}

describe('coverage matrix 320px and accessibility CSS', () => {
  const appCss = readFileSync(new URL('../services/home/app/app.css', import.meta.url), 'utf8');
  const feedCss = readFileSync(new URL('../services/home/app/workspace-feed.css', import.meta.url), 'utf8');

  it('wraps the matrix in a 320px-safe scroll container with fixed table layout and wrapping cells', () => {
    const wrap = cssRule(appCss, '.coverage-matrix-wrap');
    expect(wrap).toContain('max-inline-size: 100%');
    expect(wrap).toContain('min-inline-size: 0');
    expect(wrap).toContain('overflow-x: auto');
    const table = appCss.slice(appCss.indexOf('.coverage-matrix {'), appCss.indexOf('}', appCss.indexOf('.coverage-matrix {')));
    expect(table).toContain('inline-size: 100%');
    expect(table).toContain('min-inline-size: 0');
    expect(table).toContain('table-layout: fixed');
    const cells = cssRule(appCss, '.coverage-matrix th, .coverage-matrix td');
    expect(cells).toContain('overflow-wrap: anywhere');
    expect(cells).toContain('vertical-align: top');
    const mobileRule = appCss.indexOf('.coverage-matrix { font-size: 11px; }');
    expect(mobileRule).toBeGreaterThan(-1);
    expect(appCss.lastIndexOf('@media (max-width: 40rem)', mobileRule)).toBeGreaterThan(-1);
    expect(feedCss).toContain('.workspace-feed .coverage-matrix-wrap');
    expect(appCss).toContain("data-tone='success'");
    expect(appCss).toContain("data-tone='warning'");
    expect(appCss).toContain("data-tone='blocked'");
    expect(appCss).toContain("data-tone='neutral'");
    expect(feedCss).toContain("data-state='checked'");
    expect(feedCss).toContain("data-state='not-configured'");
    expect(feedCss).toContain("data-state='not-connected'");
    expect(feedCss).toContain("data-state='not-retained'");
    expect(feedCss).toContain("data-state='not-checked'");
    expect(feedCss).toContain("data-state='mixed'");
  });

  it('renders text labels alongside data-state/data-tone (never colour-only)', () => {
    const html = renderToStaticMarkup(createElement(CoverageMatrix, { coverage: fullCheckedCoverage(), language: 'en' }));
    expect(html).toContain('data-state="checked" data-tone="success"');
    expect(html).toContain('<span class="coverage-matrix-state">Checked</span>');
    expect(html).toContain('<span class="coverage-matrix-reason">Configured and checked</span>');
  });
});
