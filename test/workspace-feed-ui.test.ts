import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { WorkspaceFeedFile, WorkspaceFeedResult, WorkspaceFeedRow } from '../src/web/workspace-feed';
import { workspaceDestinationLabels, workspaceFeedHref } from '../services/home/app/workspace-copy';
import { workspaceFeedCopy, workspaceFeedDeadline, workspaceFeedFileStateKey, workspaceFeedSourceCoverageState } from '../services/home/app/workspace-feed-copy';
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
    { language: 'en', title: 'Feed', texts: ['Bounded live preview', 'Coverage and availability', 'Partial check — no all-clear',
      'Not covered', 'Unavailable', 'French not monitored', 'Monitored languages: English',
      'This file’s feed could not be loaded', 'Source language: ', 'French', 'Source-reported date',
      'Deadline', 'Official source', 'No official source link provided', 'Tracked', 'Clear filters',
      'Showing 2 of 3 readable policy files', 'Showing the newest 2 of 3 records', 'this is not an all-clear',
      '2 records hidden by file exclusions', '1 dismissed record hidden', 'Priority',
      'All flags', 'Saved / tracked', 'From date', 'To date'] },
    { language: 'fr', title: 'Fil', texts: ['Aperçu en direct limité', 'Couverture et disponibilité', 'Vérification partielle',
      'Non connecté', 'Indisponible', 'Le français n’est pas surveillé', 'Langues surveillées : Anglais',
      'Le fil de ce dossier n’a pas pu être chargé', 'Langue de la source', 'Français', 'Date déclarée par la source',
      'Échéance', 'Source officielle', 'Aucun lien vers la source officielle fourni', 'Suivi', 'Effacer les filtres',
      'Affichage de 2 des 3 dossiers consultables', 'Affichage des 2 documents les plus récents sur 3',
      'ce n’est pas une confirmation d’absence de nouveautés',
      '2 documents masqués par les exclusions du dossier', '1 document écarté masqué', 'Priorité',
      'Tous les drapeaux', 'Enregistré / suivi', 'Date de début', 'Date de fin'] },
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
    expect(filtered).toContain('ce n’est pas une confirmation d’absence de nouveautés');

    const noMatch = renderAt('?file=alpha&flag=review', 'en');
    expect(noMatch).toContain('No matching records');
    expect(noMatch).toContain('Clear filters');
    expect(noMatch).toContain('Coverage and availability');
    expect(noMatch).toContain('Not covered');
    expect(noMatch).toContain('this is not an all-clear');
  });

  it('offers only connected source families as selectable filters while keeping coverage visible', () => {
    const english = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'en' }));
    expect(english).toContain('<optgroup label="Not connected sources">');
    expect(english).toMatch(/<option[^>]*value="gazette"[^>]*>Gazette<\/option>/u);
    expect(english).toMatch(/<option[^>]*value="note"[^>]*>Notes<\/option>/u);
    expect(english).toMatch(/<option[^>]*value="publication"[^>]*disabled=""[^>]*>Publications · Not covered<\/option>/u);
    expect(english).toMatch(/<option[^>]*value="written-question"[^>]*disabled=""[^>]*>Written questions · Not covered<\/option>/u);
    expect(english).toContain('Coverage and availability');
    expect(english).toContain('Saved Gazette references only.');
    expect(english).toContain('Not covered');
    const french = render(createElement(WorkspaceFeedView, { workspaceId, data, language: 'fr' }));
    expect(french).toContain('<optgroup label="Sources non connectées">');
    expect(french).toMatch(/<option[^>]*value="publication"[^>]*disabled=""[^>]*>Publications · Non connecté<\/option>/u);
    expect(french).toContain('Couverture et disponibilité');
  });

  it('keeps EN and FR copy in parity and exposes small pure helpers', () => {
    expect(copyShape(workspaceFeedCopy.fr)).toEqual(copyShape(workspaceFeedCopy.en));
    expect(workspaceFeedCopy.en.filterFlag).toBe('Flag');
    expect(workspaceFeedCopy.fr.filterFlag).toBe('Drapeau');
    expect(workspaceFeedCopy.en.flags.priority).toBe('Priority');
    expect(workspaceFeedCopy.fr.flags.priority).toBe('Priorité');
    expect(workspaceFeedCopy.en.unconnectedSources).toBe('Not connected sources');
    expect(workspaceFeedCopy.fr.unconnectedSources).toBe('Sources non connectées');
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
    expect(workspaceFeedFileStateKey(beta)).toBe('unavailable');
    expect(workspaceFeedSourceCoverageState(alpha, 'gazette')).toBe('partial');
    expect(workspaceFeedSourceCoverageState(alpha, 'committee')).toBe('not-covered');
    expect(workspaceFeedSourceCoverageState(beta, 'gazette')).toBe('unavailable');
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
    expect(routeSource).not.toContain('export function action');
    expect(routeSource).not.toContain('useFetcher');
    expect(pageSource).toContain('useSearchParams');
    expect(pageSource).toContain('readWorkspaceFeedFilters');
    expect(pageSource).not.toContain('<form');
    expect(pageSource).not.toContain('useFetcher');
    expect(pageSource).not.toContain('method="post"');
    expect(pageSource).not.toContain('markRead');
    expect(pageSource).not.toContain('reviewedAt');
    expect(pageSource).not.toContain('review-file');
    expect(serverSource).toContain('await createWorkspaceAccess(database).requireWorkspace(actor)');
    expect(serverSource).toContain('createPolicyFiles(database).list(actor)');
    expect(serverSource).toContain('criteria: criteria?.revision.criteria');
    expect(serverSource).toContain('await readPolicyFileFeed(database, fileActor');
    expect(serverSource).toContain('Promise.allSettled');
    expect(serverSource).not.toContain('markRead');
    expect(serverSource).not.toContain('review_state');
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
