import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createStaticHandler, createStaticRouter, MemoryRouter, StaticRouterProvider } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL } from '../src/corpora/consultations';
import type { WorkspaceFeedFile, WorkspaceFeedResult, WorkspaceFeedRow } from '../src/web/workspace-feed';
import { workspaceDestinationLabels, workspaceFeedHref } from '../services/home/app/workspace-copy';
import { workspaceFeedCopy, workspaceFeedDeadline, workspaceFeedFileStateKey, workspaceFeedWhyReasons, workspaceFeedWhyText } from '../services/home/app/workspace-feed-copy';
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
    { source: 'gazette', state: 'partial', note: 'Saved Gazette references only.' },
    { source: 'committee', state: 'not-covered' },
    { source: 'note', state: 'covered' },
    { source: 'publication', state: 'not-covered' },
    { source: 'written-question', state: 'not-covered' },
  ],
  observation, checkedAt: '2026-12-16T12:00:00Z', rowCount: 2, truncated: false,
  hiddenExclusionCount: 2, dismissedCount: 1,
};
const beta: WorkspaceFeedFile = {
  id: 'beta', title: 'Housing', state: 'unavailable', hasCriteria: false,
  coverage: [], observation: null, checkedAt: null, rowCount: 0, truncated: false,
  hiddenExclusionCount: 0, dismissedCount: 0,
};
const rows: WorkspaceFeedRow[] = [
  {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'gazette:1', source: 'gazette', kind: 'notice',
    title: 'Consultation notice',
    meta: { type: 'Notice', subtype: 'Consultation notice', date: '2026-12-15', dateISO: '2026-12-15', language: 'fr',
      deadlineState: 'stated', deadline: '2026-12-20', deadlineDateISO: '2026-12-20' },
    officialUrl: 'https://gazette.example/notice', matchReasons: ['term'], flags: ['priority'], dismissed: false,
    saved: false, tracked: false,
  },
  {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'evidence:1', source: 'evidence', kind: 'Provision',
    title: 'Saved provision',
    meta: { type: 'Followed provision', dateISO: '2026-12-12', date: '2026-12-12', language: 'en' },
    officialUrl: null, matchReasons: ['saved'], flags: [], dismissed: false, saved: false, tracked: true,
  },
];
const data: WorkspaceFeedResult = {
  files: [alpha, beta], rows, fileCount: 3, fileLimit: 12, filesTruncated: true,
  rowLimit: 60, totalRowCount: 3, rowsTruncated: true, language: 'en', generatedAt: '2026-12-17T12:00:00Z',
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

function copyShape(value: unknown): unknown {
  if (typeof value === 'function') return 'fn:' + value.length;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, copyShape(nested)]));
  }
  return typeof value;
}

describe('workspace feed UI rendering', () => {
  it.each([
    { language: 'en', title: 'Feed', texts: ['Bounded live preview', 'Coverage and availability', 'Partial',
      'Not covered', 'Unavailable', 'French not monitored', 'Monitored languages: English',
      'Source and language coverage: Clean electricity', 'Source and language coverage',
      'This file’s feed could not be loaded', 'Language', 'French', 'Source-reported',
      'Deadline', 'Official source', 'No official link', 'Tracked', 'Clear filters',
      'Showing 2 of 3 readable policy files', 'Showing the newest 2 of 3 records', 'never an all-clear',
      '2 records hidden by file exclusions', '1 dismissed record hidden', 'Priority',
      'All flags', 'Saved / tracked', 'From date', 'To date', 'Why it matched',
      'Newest first · source-reported date'] },
    { language: 'fr', title: 'Fil', texts: ['Aperçu en direct limité', 'Couverture et disponibilité', 'Partiel',
      'Non connecté', 'Indisponible', 'Le français n’est pas surveillé', 'Langues surveillées : Anglais',
      'Couverture par source et langue : Clean electricity',
      'Le fil de ce dossier n’a pas pu être chargé', 'Langue', 'Français', 'Déclarée par la source',
      'Échéance', 'Source officielle', 'Aucun lien officiel', 'Suivi', 'Effacer les filtres',
      'Affichage de 2 des 3 dossiers consultables', 'Affichage des 2 documents les plus récents sur 3',
      'ne confirme jamais l’absence de changements',
      '2 documents masqués par les exclusions du dossier', '1 document écarté masqué', 'Priorité',
      'Tous les drapeaux', 'Enregistré / suivi', 'Date de début', 'Date de fin', 'Pourquoi cela correspond',
      'Plus récent d’abord · date déclarée par la source'] },
  ] as const)('renders records, source state, metadata, links and bounded preview honestly ($language)', ({ language, title, texts }) => {
    const html = render(createElement(WorkspaceFeedView, { workspaceId, data, language }));
    expect(html).toContain(`<h1 id="workspace-feed-title">${title}</h1>`);
    for (const text of texts) expect(html).toContain(text);
    expect(html).toContain('role="search"');
    expect(html).toContain('Consultation notice');
    expect(html).toContain(language === 'fr'
      ? 'href="/workspaces/ws/files/alpha?lang=fr&amp;reader=gazette%3A1&amp;official=https%3A%2F%2Fgazette.example%2Fnotice"'
      : 'href="/workspaces/ws/files/alpha?reader=gazette%3A1&amp;official=https%3A%2F%2Fgazette.example%2Fnotice"');
    expect(html).toContain(language === 'fr'
      ? 'href="/workspaces/ws/files/alpha?lang=fr"'
      : 'href="/workspaces/ws/files/alpha"');
    expect(html).toContain('href="https://gazette.example/notice"');
    expect(html).toContain('lang="fr"');
    expect(html).toContain('<time dateTime="2026-12-15">');
    expect(html).not.toContain('2026-12-20<');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('method="post"');
    expect(html).not.toContain('Reviewed');
    expect(html).not.toContain('Mark read');
    if (language === 'fr') {
      expect(html).toContain('href="/workspaces/ws/files/alpha?lang=fr&amp;reader=gazette%3A1&amp;official=https%3A%2F%2Fgazette.example%2Fnotice"');
      expect(html).toContain('href="/workspaces/ws/files/alpha?lang=fr"');
    }
  });

  it('distinguishes loading, no files, empty preview and complete-failure states', () => {
    const loadingEn = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'en', loading: true }));
    expect(loadingEn).toContain('Checking your authorized files…');
    expect(loadingEn).toContain('role="status"');
    expect(loadingEn).toContain('aria-busy="true"');
    const loadingFr = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'fr', loading: true }));
    expect(loadingFr).toContain('Vérification de vos dossiers autorisés…');

    const noFiles = render(createElement(WorkspaceFeedView, {
      workspaceId, data: { ...data, files: [], rows: [], fileCount: 0, filesTruncated: false, totalRowCount: 0, rowsTruncated: false }, language: 'en',
    }));
    expect(noFiles).toContain('No policy files yet');
    expect(noFiles).toContain('href="/workspaces/ws/files"');
    expect(noFiles).not.toContain('Coverage and availability');

    const empty = render(createElement(WorkspaceFeedView, {
      workspaceId, data: { ...data, files: [alpha], rows: [], fileCount: 1, filesTruncated: false, totalRowCount: 0, rowsTruncated: false }, language: 'en',
    }));
    expect(empty).toContain('Nothing in this bounded preview');
    expect(empty).toContain('not proof that nothing changed');
    expect(empty).toContain('Coverage and availability');

    const failed = render(createElement(WorkspaceFeedView, {
      workspaceId, data: { ...data, files: [beta], rows: [], fileCount: 1, filesTruncated: false, totalRowCount: 0, rowsTruncated: false }, language: 'en',
    }));
    expect(failed).toContain('role="alert"');
    expect(failed).toContain('Feed unavailable');
    expect(failed).toContain('We couldn’t load the feed across your authorized files');
    expect(failed).toContain('href="/workspaces/ws/feed"');
    expect(failed).toContain('Try again');
  });

  it('applies URL filters to the bounded rows and keeps language and reset behavior visible', () => {
    const filtered = renderAt('?lang=fr&file=alpha&source=gazette&language=fr&flag=priority&from=2026-12-14&to=2026-12-16', 'fr');
    expect(filtered).toContain('Consultation notice');
    expect(filtered).not.toContain('Saved provision');
    expect(filtered).toContain('1 document sur 2');
    expect(filtered).toContain('6 filtres appliqués');
    expect(filtered).toContain('role="search"');
    expect(filtered).toContain('Effacer les filtres');
    expect(filtered).toContain('Couverture et disponibilité');
    expect(filtered).toContain('ne confirme jamais l’absence de changements');

    const noMatch = renderAt('?file=alpha&flag=review', 'en');
    expect(noMatch).toContain('No matching records');
    expect(noMatch).toContain('Clear filters');
    expect(noMatch).toContain('Coverage and availability');
    expect(noMatch).toContain('Not covered');
    expect(noMatch).toContain('never an all-clear');
  });

  it('offers only connected source families as selectable filters while keeping coverage visible', () => {
    const english = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'en' }));
    expect(english).toContain('<optgroup label="Not connected or mixed sources">');
    expect(english).toMatch(/<option[^>]*value="gazette"[^>]*>Gazette<\/option>/u);
    expect(english).toMatch(/<option[^>]*value="note"[^>]*>Notes<\/option>/u);
    expect(english).toMatch(/<option[^>]*value="publication"[^>]*disabled=""[^>]*>Publications · Not covered<\/option>/u);
    expect(english).toMatch(/<option[^>]*value="written-question"[^>]*disabled=""[^>]*>Written questions · Not covered<\/option>/u);
    expect(english).toContain('Coverage and availability');
    expect(english).not.toContain('Saved Gazette references only.');
    expect(english).toContain('Not covered');
    expect(english).toContain('<table class="coverage-matrix">');
    expect(english).toContain('Producer did not report this language');
    const french = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'fr' }));
    expect(french).toContain('<optgroup label="Sources non connectées ou mixtes">');
    expect(french).toMatch(/<option[^>]*value="publication"[^>]*disabled=""[^>]*>Publications · Non connecté<\/option>/u);
    expect(french).toContain('Couverture et disponibilité');
    expect(french).toContain('<caption>Couverture par source et langue : Clean electricity</caption>');
  });

  it('renders unavailable file matrices as explicit unavailable cells and includes them in summary totals', () => {
    const english = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'en' }));
    expect(english).toContain('2 files in this preview · 0 of 44 source-language cells checked · 0 partial · 44 other, unavailable or not checked · 1 file unavailable');
    const betaStart = english.indexOf('<caption>Source and language coverage: Housing</caption>');
    expect(betaStart).toBeGreaterThan(-1);
    const betaTable = english.slice(betaStart, english.indexOf('</table>', betaStart));
    expect(betaTable.match(/data-state="unavailable" data-tone="blocked"/gu)).toHaveLength(22);
    expect(betaTable.match(/Storage unavailable/gu)).toHaveLength(22);
    expect(betaTable).not.toContain('Producer did not report this language');
    expect(betaTable).not.toContain('Not connected');

    const french = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'fr' }));
    expect(french).toContain('2 dossiers dans cet aperçu · 0 sur 44 cellules source-langue vérifiées · 0 partielles · 44 autres, indisponibles ou non vérifiées · 1 dossier indisponible');
    const frStart = french.indexOf('<caption>Couverture par source et langue : Housing</caption>');
    expect(frStart).toBeGreaterThan(-1);
    const frTable = french.slice(frStart, french.indexOf('</table>', frStart));
    expect(frTable.match(/data-state="unavailable" data-tone="blocked"/gu)).toHaveLength(22);
    expect(frTable.match(/Stockage indisponible/gu)).toHaveLength(22);
  });

  it('keeps EN and FR copy in parity and exposes small pure helpers', () => {
    expect(copyShape(workspaceFeedCopy.fr)).toEqual(copyShape(workspaceFeedCopy.en));
    expect(workspaceFeedCopy.en.filterFlag).toBe('Flag');
    expect(workspaceFeedCopy.fr.filterFlag).toBe('Drapeau');
    expect(workspaceFeedCopy.en.flags.priority).toBe('Priority');
    expect(workspaceFeedCopy.fr.flags.priority).toBe('Priorité');
    expect(workspaceFeedCopy.en.unconnectedSources).toBe('Not connected or mixed sources');
    expect(workspaceFeedCopy.fr.unconnectedSources).toBe('Sources non connectées ou mixtes');
    expect(workspaceFeedCopy.en.sourceStates.mixed).toBe('Mixed');
    expect(workspaceFeedCopy.fr.sourceStates.mixed).toBe('Mixte');
    expect(workspaceDestinationLabels.en.feed).toBe('Feed');
    expect(workspaceDestinationLabels.fr.feed).toBe('Fil');
    const firstRow = rows[0];
    if (!firstRow) throw new Error('Expected the feed fixture row.');
    expect(workspaceFeedDeadline(firstRow.meta, 'en')).toContain('Deadline');
    expect(workspaceFeedDeadline(firstRow.meta, 'en')).not.toContain('2026-12-20');
    expect(workspaceFeedDeadline(firstRow.meta, 'fr')).toContain('Échéance');
    expect(workspaceFeedDeadline({ type: 'Notice', deadlineState: 'not-stated' }, 'en')).toBe('Deadline: not stated in this record');
    expect(workspaceFeedDeadline({ type: 'Notice' }, 'en')).toBeNull();
    expect(workspaceFeedFileStateKey(alpha)).toBe('partial');
    expect(workspaceFeedFileStateKey({ ...alpha, observation: { ...observation, outcome: 'success' } })).toBe('success');
    expect(workspaceFeedFileStateKey(beta)).toBe('unavailable');
    expect(workspaceFeedCopy.en.coverageMatrix.caption).toBe('Source and language coverage');
    expect(workspaceFeedCopy.fr.coverageMatrix.caption).toBe('Couverture par source et langue');
    expect(workspaceFeedHref('ws / 1')).toBe('/workspaces/ws%20%2F%201/feed');
  });

  it('keeps access, feature gating and no-mutation boundaries in source', () => {
    const routeSource = readFileSync(new URL('../services/home/app/routes/workspace-feed.tsx', import.meta.url), 'utf8');
    const pageSource = readFileSync(new URL('../services/home/app/workspace-feed-page.tsx', import.meta.url), 'utf8');
    const serverSource = readFileSync(new URL('../src/web/workspace-feed.server.ts', import.meta.url), 'utf8');
    const copySource = readFileSync(new URL('../services/home/app/workspace-copy.ts', import.meta.url), 'utf8');
    const scopeSource = readFileSync(new URL('../services/home/app/routes/workspace-scope.tsx', import.meta.url), 'utf8');
    const routesSource = readFileSync(new URL('../services/home/app/routes.ts', import.meta.url), 'utf8');
    expect(routeSource).toContain("featureMiddleware('workspace.file_feed')");
    expect(routeSource).toContain("featureDenial(context, 'workspace.core') ?? featureDenial(context, 'workspace.file_feed')");
    expect(routeSource.match(/workspaceApiRequestResolved\(env, gate\.workspaceId\)/gu)).toHaveLength(1);
    expect(routeSource).toContain('readWorkspaceFeed(gate.database');
    expect(routeSource).toContain('workspaceReadError(error, gate.headers)');
    expect(routeSource).toContain('shouldRevalidate');
    expect(routeSource).toContain('workspaceFeedFilterParamKeys');
    expect(routeSource).toContain('export async function action');
    expect(routeSource).toContain("intent === 'save-source-evidence'");
    expect(routeSource).toContain("intent === 'add-source-to-brief'");
    expect(routeSource).toContain("intent === 'flag' || intent === 'unflag'");
    expect(routeSource).toContain("intent === 'dismiss'");
    expect(routeSource).toContain("intent === 'undismiss'");
    expect(routeSource).not.toContain('review-file');
    expect(routeSource).not.toContain('markRead');
    expect(routeSource).not.toContain('reviewedAt');
    expect(routeSource).not.toContain('useFetcher');
    expect(routeSource).toContain("requireFeature(context, 'workspace.flags')");
    expect(routeSource).toContain("requireFeature(context, 'workspace.brief')");
    expect(routeSource).toContain("featureState(context, 'workspace.flags').allowed");
    expect(routeSource).toContain("featureState(context, 'workspace.reader').allowed");
    expect(routeSource).toContain('canWrite: gate.canWritePolicy');
    expect(routeSource).toContain("featureState(context, 'workspace.brief').allowed");
    expect(routeSource).toContain('workspaceFeedDismissalTerm');
    expect(routeSource).toContain('addEvidenceToBrief');
    expect(routeSource).toContain('saveSourceEvidence');
    expect(pageSource).toContain('useSearchParams');
    expect(pageSource).toContain('readWorkspaceFeedFilters');
    expect(pageSource).toContain('useLocation');
    expect(pageSource).toContain('const actionPath = `${pathname}${search}`;');
    expect(pageSource).toContain('<PolicyFileEvidenceActions');
    expect(pageSource).toContain('editableFeedEvidenceActions');
    expect(pageSource).toContain('buildReader');
    expect(pageSource).toContain('readerCitation(record, readerCitationLabels(language))');
    expect(pageSource).toContain('evidenceProof: row.evidenceProof');
    expect(pageSource).toContain('sourceKey: row.sourceKey');
    expect(pageSource).not.toContain('name="proof"');
    expect(pageSource).not.toContain('name="sourceKey"');
    expect(pageSource).not.toContain('save-source-evidence');
    expect(pageSource).not.toContain('add-source-to-brief');
    expect(pageSource).not.toContain('markRead');
    expect(pageSource).not.toContain('reviewedAt');
    expect(pageSource).not.toContain('review-file');
    expect(pageSource).not.toContain('value="flag"');
    const openReaderBlock = pageSource.slice(pageSource.indexOf('const openRowReader'), pageSource.indexOf('const closeReader'));
    expect(openReaderBlock).toContain('setLocalReaderKey(row.recordKey)');
    expect(openReaderBlock).not.toContain('setSearchParams');
    expect(openReaderBlock).not.toContain('navigate(');
    expect(openReaderBlock).not.toContain('window.location');
    const closeReaderBlock = pageSource.slice(pageSource.indexOf('const closeReader'), pageSource.indexOf('const content'));
    expect(closeReaderBlock).toContain("next.delete('reader')");
    expect(closeReaderBlock).toContain("next.delete('official')");
    expect(closeReaderBlock).toContain('{ replace: true }');
    expect(pageSource).toContain('!rowActions && <p className="workspace-editorial-meta workspace-feed-readonly">');
    expect(pageSource).toContain('flagsEnabled && canWrite');
    expect(serverSource).toContain('await createWorkspaceAccess(database).requireWorkspace(actor)');
    expect(serverSource).toContain('createPolicyFiles(database).list(actor)');
    expect(serverSource).toContain('criteria: criteria?.revision.criteria');
    expect(serverSource).toContain('await readPolicyFileFeed(database, fileActor');
    expect(serverSource).toContain('Promise.allSettled');
    expect(serverSource).not.toContain('markRead');
    expect(serverSource).not.toContain('review_state');
    expect(serverSource).not.toMatch(/\b(?:SELECT|INSERT|UPDATE|DELETE)\b/u);
    expect(copySource).toContain('workspaceFeedHref');
    expect(copySource).toContain("feed: 'Feed'");
    expect(copySource).toContain("feed: 'Fil'");
    expect(scopeSource).toContain('feed: Rss');
    expect(scopeSource).toContain('<NavLink to={localeHref(href, language)} end>');
    expect(routesSource).toContain("route('feed', 'routes/workspace-feed.tsx')");
  });
});

describe('workspace feed rights attribution', () => {
  const consultationNotice = 'Contains information licensed under the Open Government Licence – Canada. Source: Government of Canada Open Dialogue – Consultations catalogue. Licence: https://open.canada.ca/en/open-government-licence-canada; dataset: https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-8f00-123456789abc.';
  const fundingNotice = 'Source: Natural Sciences and Engineering Research Council of Canada (NSERC). Metadata only; not the official version. Non-commercial use only under the Canada.ca Terms and conditions (https://www.canada.ca/en/transparency/terms.html); commercial reproduction is not approved.';
  const attributedRows: WorkspaceFeedRow[] = [
    {
      fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'consultation:1:en', source: 'consultation', kind: 'consultation',
      title: 'Consultation notice', meta: { type: 'Consultation', subtype: 'ESDC · Open', date: '2026-12-15', dateISO: '2026-12-15', language: 'en', attribution: consultationNotice },
      officialUrl: 'https://example.test/consultation', matchReasons: ['term'], flags: [], dismissed: false, saved: false, tracked: false,
    },
    {
      fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'funding:1:en', source: 'funding', kind: 'funding',
      title: 'Funding opportunity', meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en', attribution: fundingNotice },
      officialUrl: 'https://example.test/funding', matchReasons: ['term'], flags: [], dismissed: false, saved: false, tracked: false,
    },
  ];
  const attributedData: WorkspaceFeedResult = {
    ...data, rows: attributedRows, files: [{ ...alpha, rowCount: attributedRows.length }], totalRowCount: attributedRows.length, rowsTruncated: false,
  };

  it.each([
    { language: 'en', label: 'Rights notice', ogl: 'Open Government Licence – Canada', nonCommercial: 'Non-commercial use only' },
    { language: 'fr', label: 'Avis sur les droits', ogl: 'Open Government Licence – Canada', nonCommercial: 'Non-commercial use only' },
  ] as const)('renders compact source-language attribution with links in $language UI', ({ language, label, ogl, nonCommercial }) => {
    const html = render(createElement(WorkspaceFeedView, { workspaceId, data: attributedData, language }));
    expect(html).toContain(label);
    expect(html).toContain(ogl);
    expect(html).toContain(nonCommercial);
    expect(html).toContain('<ul class="feed-attribution-list" lang="en">');
    expect(html).toContain('href="https://open.canada.ca/en/open-government-licence-canada"');
    expect(html).toContain('href="https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-8f00-123456789abc"');
    expect(html).toContain('href="https://www.canada.ca/en/transparency/terms.html"');
    expect(html).toContain('reader=funding%3A1%3Aen&amp;official=https%3A%2F%2Fexample.test%2Ffunding');
    expect(html).not.toContain('<form');
    expect(html).not.toContain('method="post"');
  });
});

describe('workspace feed row explanation, actions and in-place reader', () => {
  const proofBillRow: WorkspaceFeedRow = {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'bill:45-1-c-42:en', source: 'bill', kind: 'bill',
    title: 'Wetlands Act',
    meta: { type: 'Bill', date: '2026-12-01', dateISO: '2026-12-01', language: 'en' },
    officialUrl: 'https://parl.example/bill/c-42', matchReasons: ['term', 'question'], flags: [],
    dismissed: false, saved: false, tracked: false,
    evidenceProof: 'fixture-proof-bill', sourceKey: 'fixture-source-bill', readerContentState: 'metadata-only',
    bill: { session: '45-1', key: 'c-42', legisInfoId: 42, status: 'Under consideration', firstReadingDate: '2026-12-01' },
  };
  const savedStatuteRow: WorkspaceFeedRow = {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'evidence:provision-1', source: 'evidence', kind: 'Provision',
    title: 'Clean Electricity Act, s. 4',
    meta: { type: 'Followed provision', date: '2026-12-10', dateISO: '2026-12-10', language: 'en' },
    officialUrl: 'https://laws-lois.justice.gc.ca/eng/acts/c-1/', matchReasons: ['saved'], flags: [],
    dismissed: false, saved: true, tracked: false, sourceKey: 'fixture-source-statute',
    readerContentState: 'excerpt', readerExcerpt: 'Provision excerpt from server.',
  };
  const savedGazetteRow: WorkspaceFeedRow = {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'gazette:saved-1', source: 'gazette', kind: 'Notice',
    title: 'Saved Gazette notice',
    meta: { type: 'Notice', date: '2026-12-14', dateISO: '2026-12-14', language: 'fr' },
    officialUrl: 'https://gazette.example/saved', matchReasons: ['saved'], flags: ['priority'],
    dismissed: false, saved: true, tracked: false, sourceKey: 'fixture-source-gazette',
    gazetteEvent: { position: 1, nativeId: 'native-1', revisionId: 'rev-1', language: 'fr' },
    readerContentState: 'metadata-only',
  };
  const noteReaderRow: WorkspaceFeedRow = {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'note:reader-1', source: 'note', kind: 'Note',
    title: 'Source note',
    meta: { type: 'Shared note', date: '2026-12-13', dateISO: '2026-12-13', language: 'fr' },
    officialUrl: 'https://example.test/note', matchReasons: ['structural-link'], flags: [],
    dismissed: false, saved: true, tracked: false,
    readerContentState: 'full', readerExcerpt: 'Texte source de la note.',
  };
  const noteMissingStateRow: WorkspaceFeedRow = {
    ...noteReaderRow, recordKey: 'note:no-state', title: 'Outside preview note',
    readerContentState: undefined, readerExcerpt: undefined,
  };
  const fundingRow: WorkspaceFeedRow = {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'funding:nserc:en', source: 'funding', kind: 'funding',
    title: 'Funding opportunity',
    meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en',
      attribution: 'Source: NSERC. Non-commercial use only under the Canada.ca Terms and conditions (https://www.canada.ca/en/transparency/terms.html).' },
    officialUrl: 'https://example.test/funding', matchReasons: ['term'], flags: [],
    dismissed: false, saved: false, tracked: false,
  };
  const consultationMetadata = {
    id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language: 'en' as const,
    title: 'Accessibility consultation', issuer: 'Employment and Social Development Canada',
    statusCode: 'O', status: 'Open', startDate: '2026-10-27', endDate: '2027-01-29',
    officialUrl: 'https://www.canada.ca/en/consultation.html', sourceLinkKind: 'official' as const, sourceLinkGap: false,
    observedAt: '2026-11-24T12:00:00.000Z', revision: 1, firstObservedAt: '2026-10-27T12:00:00.000Z',
  };
  const proofConsultationRow: WorkspaceFeedRow = {
    fileId: 'alpha', fileTitle: 'Clean electricity', recordKey: 'consultation:proof:en', source: 'consultation',
    kind: 'consultation', title: 'Accessibility consultation',
    meta: { type: 'Consultation', subtype: 'Employment and Social Development Canada · Open',
      date: '2026-10-27', dateISO: '2026-10-27', deadline: '2027-01-29', deadlineState: 'stated',
      deadlineDateISO: '2027-01-29', language: 'en', attribution: CONSULTATION_ATTRIBUTIONS.en },
    officialUrl: consultationMetadata.officialUrl, matchReasons: ['term'], flags: [], dismissed: false,
    saved: false, tracked: false, evidenceProof: 'fixture-proof-consultation',
    sourceKey: 'fixture-source-consultation', consultation: consultationMetadata,
    readerContentState: 'metadata-only',
  };
  const readOnlyConsultationRow: WorkspaceFeedRow = {
    ...proofConsultationRow, recordKey: 'consultation:read-only:en', title: 'Unproven consultation',
    evidenceProof: undefined, sourceKey: undefined,
  };
  const whyRow: WorkspaceFeedRow = {
    ...noteReaderRow, recordKey: 'note:why', title: 'Why row', saved: true,
    matchReasons: ['term', 'question', 'study-link', 'structural-link', 'saved', 'flagged', 'excluded'],
  };
  function feedDataWith(rowsOverride: WorkspaceFeedRow[]): WorkspaceFeedResult {
    return {
      ...data,
      files: [{ ...alpha, rowCount: rowsOverride.length }],
      rows: rowsOverride,
      totalRowCount: rowsOverride.length,
      rowsTruncated: false,
      filesTruncated: false,
      fileCount: 1,
    };
  }

  it('explains why each row matched, names file membership and labels source/language/date/deadline', async () => {
    const whyData = feedDataWith([whyRow]);
    const english = await renderDataFeed('', { data: whyData, language: 'en' });
    expect(english).toContain('Why it matched:');
    expect(english).not.toContain('Why matched:');
    expect(english).toContain('Matched a watch term · Matched the policy question · Linked to a study · Linked to this file · Saved to this file · Flagged');
    expect(english).not.toContain('No watch criteria');
    expect(english).not.toContain('filterWorkspaceFeedRows');

    const french = await renderDataFeed('?lang=fr', { data: whyData, language: 'fr' });
    expect(french).toContain('Pourquoi cela correspond :');
    expect(french).not.toContain('Pourquoi :');
    expect(french).toContain('Correspond à un terme de veille · Correspond à la question de politique · Lié à une étude · Lié à ce dossier · Enregistré dans ce dossier · Signalé');
    expect(french).not.toContain('Matched a watch term');

    const englishLabels = renderAt('', 'en');
    for (const label of ['Source-reported:', 'Deadline', 'Why it matched:', 'No official link', 'Official source']) {
      expect(englishLabels).toContain(label);
    }
    expect(englishLabels).toContain('>Gazette<');
    expect(englishLabels).toContain('>English<');
    expect(englishLabels).toContain('>French<');
    expect(englishLabels).not.toContain('Policy file:');
    expect(englishLabels).not.toContain('Source family');
    expect(englishLabels).not.toContain('Source language');
    expect(englishLabels).not.toContain('Why this matched');
    expect(englishLabels).not.toContain('No official source link provided');
    const frenchLabels = renderAt('?lang=fr', 'fr');
    for (const label of ['Déclarée par la source :', 'Échéance', 'Pourquoi cela correspond :', 'Aucun lien officiel', 'Source officielle']) {
      expect(frenchLabels).toContain(label);
    }
    expect(frenchLabels).toContain('>Gazette<');
    expect(frenchLabels).toContain('>Anglais<');
    expect(frenchLabels).toContain('>Français<');
    expect(frenchLabels).not.toContain('Famille de source');
    expect(frenchLabels).not.toContain('Langue de la source');
    expect(frenchLabels).not.toContain('Pourquoi ce résultat correspond');
    expect(frenchLabels).not.toContain('Aucun lien vers la source officielle fourni');
    expect(workspaceFeedWhyReasons(['term', 'question', 'study-link', 'structural-link', 'saved', 'flagged', 'excluded'], 'en'))
      .toEqual(['Matched a watch term', 'Matched the policy question', 'Linked to a study', 'Linked to this file', 'Saved to this file', 'Flagged']);
    expect(workspaceFeedWhyText(['excluded', 'unknown' as never], 'en')).toBe('');
    expect(workspaceFeedCopy.en.whyLabel).toBe('Why it matched');
    expect(workspaceFeedCopy.fr.whyLabel).toBe('Pourquoi cela correspond');
    expect(workspaceFeedCopy.en.filterSource).toBe('Source');
    expect(workspaceFeedCopy.fr.filterSource).toBe('Source');
    expect(workspaceFeedCopy.en.sourceDate).toBe('Source-reported');
    expect(workspaceFeedCopy.fr.sourceDate).toBe('Déclarée par la source');

    const noWhy = await renderDataFeed('', { data: feedDataWith([{ ...whyRow, matchReasons: [] }]), language: 'en' });
    expect(noWhy).not.toContain('Why it matched:');
  });

  it('renders proof-backed Save and Add forms only from server proof fields and preserves filters and language', async () => {
    const proofData = feedDataWith([proofBillRow]);
    const french = await renderDataFeed('?lang=fr&file=alpha', {
      data: proofData, language: 'fr', canWrite: true, canBrief: true,
    });
    expect(french).toContain('action="/workspaces/ws/feed?lang=fr&amp;file=alpha"');
    expect(french).toContain('name="intent" value="save-source-evidence"');
    expect(french).toContain('name="intent" value="add-source-to-brief"');
    expect(french.match(/name="fileId" value="alpha"/gu)?.length).toBeGreaterThanOrEqual(2);
    expect(french).toContain('name="proof" value="fixture-proof-bill"');
    expect(french).toContain('name="sourceKey" value="fixture-source-bill"');
    expect(french).toContain('Enregistrer dans le dossier');
    expect(french).toContain('Ajouter à la note de breffage');
    expect(french).not.toContain('Document en lecture seule');

    const noProofData = feedDataWith([{ ...proofBillRow, evidenceProof: undefined, sourceKey: undefined }]);
    const noProof = await renderDataFeed('?file=alpha', { data: noProofData, language: 'en', canWrite: true, canBrief: true });
    expect(noProof).not.toContain('save-source-evidence');
    expect(noProof).not.toContain('add-source-to-brief');
    expect(noProof).toContain('Read-only record — Save to file and Add to brief are not available for this source.');

    const proofWithoutBrief = await renderDataFeed('?file=alpha', { data: proofData, language: 'en', canWrite: true, canBrief: false });
    expect(proofWithoutBrief).toContain('name="intent" value="save-source-evidence"');
    expect(proofWithoutBrief).not.toContain('name="intent" value="add-source-to-brief"');
    const readOnlyViewer = await renderDataFeed('?file=alpha', { data: proofData, language: 'en', canWrite: false, canBrief: true });
    expect(readOnlyViewer).not.toContain('save-source-evidence');
    expect(readOnlyViewer).not.toContain('add-source-to-brief');
    expect(readOnlyViewer).toContain('Read-only record');
  });

  it('renders proof-backed consultation Save and Add only with server proof and metadata, in both row and metadata-only reader', async () => {
    const proofData = feedDataWith([proofConsultationRow]);
    const english = await renderDataFeed('?file=alpha&reader=' + encodeURIComponent(proofConsultationRow.recordKey), {
      data: proofData, language: 'en', readerEnabled: true, canWrite: true, canBrief: true,
    });
    const rowSurface = english.slice(0, english.indexOf('<dialog'));
    const dialog = english.slice(english.indexOf('<dialog'));
    for (const surface of [rowSurface, dialog]) {
      expect(surface).toContain('name="intent" value="save-source-evidence"');
      expect(surface).toContain('name="intent" value="add-source-to-brief"');
      expect(surface).toContain('name="proof" value="fixture-proof-consultation"');
      expect(surface).toContain('name="sourceKey" value="fixture-source-consultation"');
      expect(surface).toContain('Save to file');
      expect(surface).toContain('Add to brief');
      expect(surface).toContain('Open Government Licence – Canada');
      expect(surface).toContain('https://open.canada.ca/en/open-government-licence-canada');
      expect(surface).toContain(CONSULTATION_DATASET_URL);
    }
    expect(dialog).toContain('policy-reader-caption');
    expect(dialog).toContain('Consultations · consultation');
    expect(dialog).toContain('Metadata only — no description, outcome report, participation notice or submission is stored here.');
    expect(dialog).not.toContain('policy-reader-body');
    expect(dialog).toContain('<ul class="feed-attribution-list" lang="en">');

    const french = await renderDataFeed('?lang=fr&file=alpha&reader=' + encodeURIComponent(proofConsultationRow.recordKey), {
      data: proofData, language: 'fr', readerEnabled: true, canWrite: true, canBrief: true,
    });
    expect(french).toContain('Enregistrer dans le dossier');
    expect(french).toContain('Ajouter à la note de breffage');
    expect(french).toContain('Métadonnées seulement — aucune description, aucun rapport de résultats, avis de participation ni mémoire n’est enregistré ici. Consultez l’avis officiel.');
    expect(french).toContain('>Consultations<');
    expect(french).not.toContain('Famille de source');

    const readOnlyData = feedDataWith([readOnlyConsultationRow]);
    const readOnly = await renderDataFeed('?file=alpha', {
      data: readOnlyData, language: 'en', readerEnabled: true, canWrite: true, canBrief: true,
    });
    expect(readOnly).not.toContain('save-source-evidence');
    expect(readOnly).not.toContain('add-source-to-brief');
    expect(readOnly).not.toContain('name="proof"');
    expect(readOnly).toContain('Read-only record — Save to file and Add to brief are not available for this source.');
    expect(readOnly).toContain('Open Government Licence – Canada');

    const forgedMetadata = feedDataWith([{ ...readOnlyConsultationRow, consultation: undefined,
      evidenceProof: 'forged-proof', sourceKey: 'forged-key' }]);
    const forged = await renderDataFeed('?file=alpha', {
      data: forgedMetadata, language: 'en', readerEnabled: true, canWrite: true, canBrief: true,
    });
    expect(forged).not.toContain('save-source-evidence');
    expect(forged).not.toContain('add-source-to-brief');
    expect(forged).not.toContain('forged-proof');
  });

  it('never shows Save or Add for non-proof rows and offers official link, read-only note and Copy citation', async () => {
    const nonProofData = feedDataWith([fundingRow]);
    const english = await renderDataFeed('?file=alpha', { data: nonProofData, language: 'en', canWrite: true, canBrief: true });
    expect(english).not.toContain('save-source-evidence');
    expect(english).not.toContain('add-source-to-brief');
    expect(english).not.toContain('name="proof"');
    expect(english).not.toContain('name="sourceKey"');
    expect(english).toContain('Read-only record — Save to file and Add to brief are not available for this source.');
    expect(english).toContain('href="https://example.test/funding"');
    expect(english).toContain('>Copy citation</button>');
    const french = await renderDataFeed('?lang=fr&file=alpha', { data: nonProofData, language: 'fr', canWrite: true, canBrief: true });
    expect(french).toContain('Document en lecture seule — Enregistrer dans le dossier et Ajouter à la note de breffage ne sont pas disponibles pour cette source.');
    expect(french).toContain('>Copier la référence</button>');
  });

  it('shows Add only for a saved statute and a linked saved Gazette row while keeping Save absent', async () => {
    const statuteData = feedDataWith([savedStatuteRow]);
    const statute = await renderDataFeed('?file=alpha', { data: statuteData, language: 'en', canWrite: true, canBrief: true });
    expect(statute).not.toContain('name="intent" value="save-source-evidence"');
    expect(statute).toContain('name="intent" value="add-source-to-brief"');
    expect(statute).toContain('name="sourceKey" value="fixture-source-statute"');
    expect(statute).not.toContain('Read-only record');

    const gazetteData = feedDataWith([savedGazetteRow]);
    const gazette = await renderDataFeed('?lang=fr&file=alpha', { data: gazetteData, language: 'fr', canWrite: true, canBrief: true });
    expect(gazette).not.toContain('name="intent" value="save-source-evidence"');
    expect(gazette).toContain('name="intent" value="add-source-to-brief"');
    expect(gazette).toContain('name="sourceKey" value="fixture-source-gazette"');
    expect(gazette).toContain('name="fileId" value="alpha"');
  });

  it('renders all four flags with active state plus dismiss reasons only when flags and write are allowed', async () => {
    const flagData = feedDataWith([proofBillRow, savedGazetteRow]);
    const english = await renderDataFeed('?lang=en&file=alpha', {
      data: flagData, language: 'en', flagsEnabled: true, canWrite: true,
    });
    expect(english).toContain('action="/workspaces/ws/feed?lang=en&amp;file=alpha"');
    for (const flag of ['priority', 'review', 'follow-up', 'irrelevant']) {
      expect(english).toContain('name="flag" value="' + flag + '"');
    }
    for (const label of ['Priority', 'Review', 'Follow-up', 'Irrelevant', 'Dismiss', 'Reason', 'Off topic', 'Term ambiguity', 'Wrong subject']) {
      expect(english).toContain(label);
    }
    expect(english).toContain('name="intent" value="flag"');
    expect(english).toContain('name="intent" value="unflag"');
    expect(english).toContain('aria-pressed="true"');
    expect(english).toContain('name="intent" value="dismiss"');
    expect(english).toContain('name="reason"');
    expect(english.match(/name="fileId" value="alpha"/gu)?.length).toBeGreaterThanOrEqual(5);
    expect(english).toContain('name="language" value="en"');
    expect(english).toContain('name="language" value="fr"');
    expect(english).not.toContain('review-file');
    expect(english).not.toContain('markRead');
    expect(english).not.toContain('reviewedAt');
    expect(english).not.toContain('Reviewed');
    expect(english).not.toContain('Mark read');

    const french = await renderDataFeed('?lang=fr&file=alpha', {
      data: flagData, language: 'fr', flagsEnabled: true, canWrite: true,
    });
    for (const label of ['Priorité', 'À revoir', 'Relance', 'Non pertinent', 'Écarter', 'Motif', 'Hors sujet', 'Terme ambigu', 'Mauvais sujet']) {
      expect(french).toContain(label);
    }
    expect(french).toContain('action="/workspaces/ws/feed?lang=fr&amp;file=alpha"');

    const flagsOff = await renderDataFeed('?file=alpha', {
      data: flagData, language: 'en', flagsEnabled: false, canWrite: true,
    });
    expect(flagsOff).not.toContain('workspace-feed-flag-option');
    expect(flagsOff).not.toContain('name="intent" value="dismiss"');
    expect(flagsOff).not.toContain('name="flag"');
    expect(flagsOff).toContain('name="intent" value="save-source-evidence"');

    const readOnly = await renderDataFeed('?file=alpha', {
      data: flagData, language: 'en', flagsEnabled: true, canWrite: false,
    });
    expect(readOnly).not.toContain('workspace-feed-flag-option');
    expect(readOnly).not.toContain('name="intent" value="dismiss"');
    expect(readOnly).not.toContain('name="flag"');
    expect(readOnly).not.toContain('save-source-evidence');
    expect(readOnly).not.toContain('add-source-to-brief');
    expect(readOnly).toContain('Read-only record');

    const noTerm = await renderDataFeed('?file=alpha', {
      data: feedDataWith([{ ...proofBillRow, dismissible: false }]), language: 'en', flagsEnabled: true, canWrite: true,
    });
    expect(noTerm).toContain('name="intent" value="flag"');
    expect(noTerm).not.toContain('name="intent" value="dismiss"');
  });

  it('lifts flag and dismiss feedback plus Undo into persistent parent-level state', () => {
    const pageSource = readFileSync(new URL('../services/home/app/workspace-feed-page.tsx', import.meta.url), 'utf8');
    expect(pageSource).toContain('function FeedFlagDismissBoundary');
    expect(pageSource).toContain('const flag = useFetcher<FlagResponse>();');
    expect(pageSource).toContain('const dismiss = useFetcher<DismissResponse>();');
    expect(pageSource).toContain('const undismiss = useFetcher<UndismissResponse>();');
    expect(pageSource).toContain('setDismissed({ fileId: dismissRequest.fileId, recordKey: data.recordKey, term: data.term, title: dismissRequest.title })');
    expect(pageSource).toContain("intent: 'undismiss', fileId: dismissed.fileId, recordKey: dismissed.recordKey, term: dismissed.term");
    expect(pageSource).toContain("flagFeedback.flag === 'irrelevant'");
    expect(pageSource.indexOf('function FeedFlagDismissBoundary')).toBeLessThan(pageSource.indexOf('function FeedRowItem'));
  });

  it('renders the shared reader in place with source-language content and app-language chrome, without editing actions when read-only', async () => {
    const noteData = feedDataWith([noteReaderRow]);
    const english = await renderDataFeed('?reader=note%3Areader-1', {
      data: noteData, language: 'en', readerEnabled: true, canWrite: false,
    });
    expect(english).toContain('class="workspace-feed-row-open"');
    expect(english).toContain('aria-label="Source note · Open reader"');
    expect(english).toContain('<dialog');
    expect(english).toContain('<article class="policy-reader-panel">');
    expect(english).toContain('<h2 id="policy-reader-title" lang="fr">Source note</h2>');
    expect(english).toContain('<p class="policy-reader-body" lang="fr">Texte source de la note.</p>');
    expect(english).toContain('Close');
    expect(english).toContain('Copy citation');
    expect(english).toContain('Official source (external)');
    expect(english).not.toContain('Fermer');
    expect(english).not.toContain('save-source-evidence');
    expect(english).not.toContain('add-source-to-brief');

    const french = await renderDataFeed('?lang=fr&reader=note%3Areader-1', {
      data: noteData, language: 'fr', readerEnabled: true, canWrite: true, canBrief: true,
    });
    expect(french).toContain('Fermer');
    expect(french).toContain('Copier la référence');
    expect(french).toContain('Source officielle (externe)');
    expect(french).toContain('<h2 id="policy-reader-title" lang="fr">Source note</h2>');
    expect(french).not.toContain('save-source-evidence');
    expect(french).not.toContain('add-source-to-brief');
    expect(french).toContain('Document en lecture seule');
  });

  it('passes file-scoped editable actions to the reader only for proof-capable rows with write access', async () => {
    const billData = feedDataWith([proofBillRow]);
    const readerSearch = '?lang=fr&reader=' + encodeURIComponent(proofBillRow.recordKey);
    const writable = await renderDataFeed(readerSearch, {
      data: billData, language: 'fr', readerEnabled: true, canWrite: true, canBrief: true,
    });
    const dialog = writable.slice(writable.indexOf('<dialog'));
    expect(dialog).toContain('Enregistrer dans le dossier');
    expect(dialog).toContain('Ajouter à la note de breffage');
    expect(dialog).toContain('name="fileId" value="alpha"');
    expect(dialog).toContain('name="proof" value="fixture-proof-bill"');
    expect(dialog).toContain('name="sourceKey" value="fixture-source-bill"');
    expect(writable.indexOf('name="intent" value="save-source-evidence"')).toBeLessThan(writable.indexOf('<dialog'));

    const readOnly = await renderDataFeed(readerSearch, {
      data: billData, language: 'fr', readerEnabled: true, canWrite: false,
    });
    const readOnlyDialog = readOnly.slice(readOnly.indexOf('<dialog'));
    expect(readOnlyDialog).not.toContain('save-source-evidence');
    expect(readOnlyDialog).not.toContain('add-source-to-brief');
    expect(readOnlyDialog).not.toContain('name="fileId"');
  });

  it('shows explicit unavailable reader states for unknown keys, unsafe official URLs and rows outside the loaded payload', async () => {
    const noteData = feedDataWith([noteReaderRow]);
    const missing = await renderDataFeed('?reader=missing&official=' + encodeURIComponent('https://example.test/missing'), {
      data: noteData, language: 'en', readerEnabled: true,
    });
    expect(missing).toContain('Reader unavailable');
    expect(missing).toContain('outside the 20-record preview');
    expect(missing).toContain('href="https://example.test/missing"');
    expect(missing).toContain('Back to feed');
    const missingDialog = missing.slice(missing.indexOf('<dialog'));
    expect(missingDialog).not.toContain('Texte source de la note.');

    const unsafe = await renderDataFeed('?reader=missing&official=javascript%3Aalert(1)', {
      data: noteData, language: 'en', readerEnabled: true,
    });
    expect(unsafe).toContain('Reader unavailable');
    expect(unsafe).not.toContain('javascript:');
    const unsafeDialog = unsafe.slice(unsafe.indexOf('<dialog'));
    expect(unsafeDialog).not.toContain('Official source');

    const noStateData = feedDataWith([noteMissingStateRow]);
    const noState = await renderDataFeed('?reader=note%3Ano-state', {
      data: noStateData, language: 'en', readerEnabled: true,
    });
    expect(noState).toContain('Reader unavailable');
    expect(noState).toContain('href="https://example.test/note"');
    expect(noState).not.toContain('policy-reader-body');

    const disabled = await renderDataFeed('?reader=note%3Areader-1', {
      data: noteData, language: 'en', readerEnabled: false,
    });
    expect(disabled).not.toContain('Reader unavailable');
    expect(disabled).not.toContain('<article class="policy-reader-panel">');
    expect(disabled).not.toContain('workspace-feed-row-open');
  });
});



describe('feed-first rich stream redesign', () => {
  const gamma: WorkspaceFeedFile = {
    ...alpha, id: 'gamma', title: 'Housing supply', rowCount: 1,
    hiddenExclusionCount: 0, dismissedCount: 0, truncated: false,
  };
  const [baseRow, savedRow] = rows;
  if (!baseRow || !savedRow) throw new Error('Expected feed fixture rows.');
  const crossRows: WorkspaceFeedRow[] = [
    { ...baseRow, recordKey: 'gazette:cross-1', fileId: 'alpha', title: 'Alpha first update' },
    { ...savedRow, recordKey: 'evidence:cross-2', fileId: 'gamma', fileTitle: 'Housing supply', title: 'Gamma second update' },
    { ...baseRow, recordKey: 'gazette:cross-3', fileId: 'alpha', title: 'Alpha third update' },
  ];
  const crossData: WorkspaceFeedResult = {
    ...data, files: [alpha, beta, gamma], rows: crossRows, fileCount: 3, totalRowCount: 3,
    rowsTruncated: false, filesTruncated: false,
  };

  it('renders one continuous cross-file stream in server row order without per-file grouping', () => {
    const html = renderAt('', 'en', crossData);
    expect(html.match(/<ul class="workspace-feed-stream" role="list">/gu)).toHaveLength(1);
    expect(html.match(/<li class="workspace-feed-card"/gu)).toHaveLength(3);
    expect(html).not.toContain('workspace-feed-group');
    expect(html).not.toContain('workspace-feed-groups');
    const first = html.indexOf('Alpha first update');
    const second = html.indexOf('Gamma second update');
    const third = html.indexOf('Alpha third update');
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
    expect(html).toContain('data-source="gazette"');
    expect(html).toContain('data-source="evidence"');
  });

  it('renders a compact Feed header with counts, last stored check, Inbox triage link and bounded copy', () => {
    const english = renderAt('', 'en', crossData);
    expect(english).toContain('<header class="workspace-feed-header">');
    expect(english).not.toContain('workspace-feed-hero');
    expect(english).not.toContain('class="workspace-feed-stat"');
    const headerEnd = english.indexOf('</header>');
    const header = english.slice(english.indexOf('<header class="workspace-feed-header">'), headerEnd);
    expect(header).toContain('<h1 id="workspace-feed-title">Feed</h1>');
    expect(header).toContain('New developments across the policy files you follow.');
    expect(header).toContain('3 files · 3 records');
    expect(header).toContain('Last stored check:');
    expect(header).toContain('Triage unread in Inbox');
    expect(header).toContain('href="/workspaces/ws"');
    expect(header).not.toContain('Policy files');
    expect(header).not.toContain('Bounded live preview');
    expect(english).toContain('href="/workspaces/ws/files"');
    expect(english).toContain('Bounded live preview');

    const french = renderAt('?lang=fr', 'fr', crossData);
    expect(french).toContain('<header class="workspace-feed-header">');
    expect(french).toContain('Les nouveautés dans les dossiers que vous suivez.');
    expect(french).toContain('3 dossiers · 3 documents');
    expect(french).toContain('Dernière vérification enregistrée :');
    expect(french).toContain('Trier les non-lus dans la boîte de réception');
    expect(french).toContain('href="/workspaces/ws?lang=fr"');
    expect(french).not.toContain('All updates');
  });

  it('folds optional filtering into one compact Filters disclosure without source-chip rows', () => {
    const all = renderAt('', 'en');
    expect(all).not.toContain('workspace-feed-chips');
    expect(all).not.toContain('workspace-feed-chip');
    expect(all).not.toContain('Filter by source');
    expect(all).not.toContain('All updates');
    expect(all).toContain('<details class="workspace-feed-filters-disclosure">');
    expect(all).toContain('<span>Filters</span>');
    expect(all).toContain('role="search" aria-label="Filter feed"');
    expect(all).toMatch(/<option[^>]*value="gazette"[^>]*>Gazette<\/option>/u);
    expect(all).toMatch(/<option[^>]*value="publication"[^>]*disabled=""[^>]*>Publications · Not covered<\/option>/u);

    const gazetteOnly = renderAt('?source=gazette', 'en');
    expect(gazetteOnly).toContain('1 of 2 records');
    expect(gazetteOnly).toContain('1 filter applied');
    expect(gazetteOnly).toContain('<span class="workspace-feed-filter-count">1</span>');
    expect(gazetteOnly).toContain('<span class="workspace-feed-filter-summary-names">Gazette</span>');
    expect(gazetteOnly).not.toContain('workspace-feed-chip');

    const filtered = renderAt('?file=alpha&flag=priority&from=2026-12-14', 'en');
    expect(filtered).toContain('<span class="workspace-feed-filter-count">3</span>');
  });

  it('keeps the files list and coverage as quiet footer sections below the stream with complete matrices and freshness', () => {
    const html = renderAt('', 'en');
    expect(html).toContain('<section class="workspace-feed-files" aria-labelledby="workspace-feed-files-title">');
    expect(html).not.toContain('workspace-feed-rail');
    expect(html).not.toContain('<aside');
    expect(html).toContain('<h2 id="workspace-feed-files-title">Your files</h2>');
    expect(html).toContain('class="workspace-feed-file-link" href="/workspaces/ws/files/alpha"');
    expect(html).toContain('class="workspace-feed-file-link" href="/workspaces/ws/files/beta"');
    expect(html).toContain('2 records hidden by file exclusions · 1 dismissed record hidden');
    expect(html).toContain('class="workspace-feed-coverage-link" href="#workspace-feed-coverage"');
    expect(html).not.toContain('workspace-feed-rail-head');
    expect(html).toContain('<section id="workspace-feed-coverage" class="workspace-feed-coverage" aria-labelledby="workspace-feed-coverage-title">');
    expect(html).toContain('<caption>Source and language coverage: Clean electricity</caption>');
    expect(html).toContain('<caption>Source and language coverage: Housing</caption>');
    expect(html).toContain('Preview assembled:');
    expect(html).toContain('Source coverage summary');

    const streamIndex = html.indexOf('<ul class="workspace-feed-stream"');
    const filesIndex = html.indexOf('<section class="workspace-feed-files"');
    const coverageIndex = html.indexOf('id="workspace-feed-coverage"');
    expect(streamIndex).toBeGreaterThan(-1);
    expect(filesIndex).toBeGreaterThan(streamIndex);
    expect(coverageIndex).toBeGreaterThan(filesIndex);
  });

  it('shows source excerpts only when the server provides honest non-metadata content', () => {
    const excerptRow: WorkspaceFeedRow = {
      ...savedRow, recordKey: 'note:excerpt', source: 'note', kind: 'Note', title: 'Excerpt note',
      readerContentState: 'full', readerExcerpt: 'Honest server excerpt.',
    };
    const metadataOnlyRow: WorkspaceFeedRow = {
      ...baseRow, recordKey: 'gazette:metadata-only', title: 'Metadata only notice',
      readerContentState: 'metadata-only', readerExcerpt: 'FORBIDDEN METADATA EXCERPT',
    };
    const html = renderAt('', 'en', {
      ...crossData, rows: [excerptRow, metadataOnlyRow], totalRowCount: 2,
    });
    expect(html).toContain('Excerpt from source');
    expect(html).toContain('Honest server excerpt.');
    expect(html).not.toContain('FORBIDDEN METADATA EXCERPT');
    const metadataCardStart = html.indexOf('Metadata only notice');
    const metadataCard = html.slice(metadataCardStart, html.indexOf('</li>', metadataCardStart));
    expect(metadataCard).not.toContain('Excerpt from source');
  });

  it('keeps the flat stream, filters and footer sections accessible and 320px-safe in CSS', () => {
    const css = readFileSync(new URL('../services/home/app/workspace-feed.css', import.meta.url), 'utf8');
    expect(css).toContain('.workspace-feed-stream {');
    const streamRule = css.slice(css.indexOf('.workspace-feed-stream {'), css.indexOf('}', css.indexOf('.workspace-feed-stream {')));
    expect(streamRule).toContain('border-block-start: 1px solid var(--border)');
    const cardRule = css.slice(css.indexOf('.workspace-feed-card {'), css.indexOf('}', css.indexOf('.workspace-feed-card {')));
    expect(cardRule).toContain('border-block-end: 1px solid var(--border)');
    expect(cardRule).not.toContain('border: 1px');
    expect(css).toContain('.workspace-feed-filters-disclosure > summary:focus-visible');
    expect(css).toContain('.workspace-feed-files-links a:focus-visible');
    expect(css).toContain('@container workspace-main (inline-size >= 44rem)');
    expect(css).not.toContain('@container workspace-main (inline-size >= 52rem)');
    expect(css).not.toContain('.workspace-feed-rail');
    expect(css).not.toContain('.workspace-feed-chip');
    expect(css).not.toContain('.workspace-feed-hero');
    expect(css).not.toContain('position: sticky');
    expect(css).toContain('@media (max-width: 24rem)');
    expect(css).toContain('overflow-wrap: anywhere');
  });
});
