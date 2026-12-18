import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { WorkspaceDigestItem, WorkspaceDigestPreview as DigestPreviewData, WorkspaceInbox, WorkspaceInboxFile } from '../src/web/workspace-inbox.server';
// @ts-expect-error Vitest transforms TSX; tooling's tsconfig leaves JSX disabled.
import { WorkspaceDigestLink, WorkspaceDigestPreview } from '../services/home/app/workspace-digest-preview';

const workspaceId = 'team';
const fileId = 'fiscal-file';
const coverage = { files: [], fileCount: 0, filesTruncated: false, coverageTruncated: false };
const ready = { state: 'ready', groups: [], limit: 20, truncated: false, coverageLimited: false,
  digestMode: 'preview-only', deliveryEnabled: false, providerEnabled: false } satisfies DigestPreviewData;
const cursor = { workspaceId, fileId, matchHighWater: 13, highWater: 66, afterPosition: 12, filters: {}, filterKey: 'fixture' };
const citation = 'https://source.example/notice?edition=fr&revision=3#text';
const item = {
  eventId: 'event-11', position: 11, source: 'gazette', language: 'fr', eventKind: 'corrected',
  sourceDate: { value: '2026-12-10', precision: 'day' }, firstObservedAt: '2026-12-16T22:30:00Z',
  sourceUrl: citation, nativeId: 'notice-2026', revisionFingerprint: 'stored-revision-3', historyCursor: cursor,
} satisfies WorkspaceDigestItem;

function render(element: ReactElement) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

describe('workspace digest preview rendering', () => {
  it.each([
    ['en', 'Only eligible unread changes from stored source observations appear here.', 'Changes kept only in history or added by backfill are excluded.', 'Nothing is scheduled or sent.'],
    ['fr', 'Seuls les changements non lus admissibles issus d’observations enregistrées figurent ici.', 'Les changements conservés uniquement dans l’historique ou ajoutés rétroactivement sont exclus.', 'Rien n’est planifié ni envoyé.'],
  ] as const)('explains the retained unread boundary and preview-only behavior (%s)', (language, eligible, excluded, previewOnly) => {
    const html = render(createElement(WorkspaceDigestPreview, { workspaceId, language, preview: ready, coverage }));
    expect(html).toContain(eligible);
    expect(html).toContain(excluded);
    expect(html).toContain(previewOnly);
  });

  it.each([
    ['en', 'Open digest preview', 'Back to inbox', 'No source changes qualify for this preview.', 'No stored coverage observations'],
    ['fr', 'Ouvrir l’aperçu du récapitulatif', 'Retour à la boîte de réception', 'Aucun changement signalé', 'Aucune observation de couverture'],
  ] as const)('shows localized navigation and distinguishes empty changes from no coverage (%s)', (language, open, back, empty, noCoverage) => {
    const previewLink = render(createElement(WorkspaceDigestLink, { workspaceId, language }));
    expect(previewLink).toContain(`href="/workspaces/team?digest=preview${language === 'fr' ? '&amp;lang=fr' : ''}"`);
    expect(previewLink).toContain(open);
    const html = render(createElement(WorkspaceDigestPreview, { workspaceId, language, preview: ready, coverage }));
    expect(html).toContain(`href="/workspaces/team${language === 'fr' ? '?lang=fr' : ''}"`);
    expect(html).toContain(back);
    expect(html).toContain(empty);
    expect(html).toContain(noCoverage);
    expect(html).not.toContain('<form');
  });

  it.each([
    ['en', 'Source edition: French', 'First observed', 'More changes qualify', 'Source link unavailable', 'Language unknown'],
    ['fr', 'Édition de la source: Français', 'Première observation', 'D’autres changements répondent', 'Lien vers la source indisponible', 'Langue inconnue'],
  ] as const)('groups cited events with stable exact history and source links (%s)', (language, edition, observed, bounded, missingLink, unknownLanguage) => {
    const preview = { ...ready, truncated: true, groups: [{ fileId, fileTitle: 'Fiscal measures', items: [item,
      { ...item, eventId: 'event-10', position: 10, sourceUrl: null, nativeId: 'unknown-edition', language: 'unknown' },
    ] }] } satisfies DigestPreviewData;
    const html = render(createElement(WorkspaceDigestPreview, { workspaceId, language, preview, coverage }));
    expect(html).toContain('<h3 class="workspace-editorial-title">');
    expect(html).toContain('Fiscal measures');
    expect(html).toContain(edition);
    expect(html).toContain(observed);
    expect(html).toContain(bounded);
    expect(html).toContain('stored-revision-3');
    expect(html).toContain(`href="${citation.replace('&', '&amp;')}" hrefLang="fr"`);
    expect(html).toContain(missingLink);
    expect(html).toContain(unknownLanguage);
    const href = /href="([^"]*#policy-file-event-11)"/u.exec(html)?.[1]?.replaceAll('&amp;', '&');
    if (!href) throw new Error('Expected a link to the durable event');
    const target = new URL(href, 'https://civicsignal.test');
    expect(target.pathname).toBe('/workspaces/team/files/fiscal-file');
    expect(target.searchParams.get('lang')).toBe(language === 'fr' ? 'fr' : null);
    expect(JSON.parse(target.searchParams.get('historyCursor') ?? '')).toEqual(cursor);
  });

  it.each([
    ['en', 'temporarily unavailable', 'Partial check', 'Coverage unknown', 'Coverage information is incomplete', '2 of 3 readable files'],
    ['fr', 'temporairement indisponibles', 'Vérification partielle', 'Couverture inconnue', 'renseignements sur la couverture sont incomplets', '2 des 3 dossiers consultables'],
  ] as const)('keeps partial and unknown coverage visible when the preview is unavailable (%s)', (language, unavailable, partial, unknown, limited, bound) => {
    const base = { id: fileId, title: 'Fiscal measures', unreadCount: 0, latestEventAt: null };
    const fileCoverage: WorkspaceInboxFile['coverage'] = { state: 'gap', lastSuccessAt: null, configuredLanguages: ['fr'], missingLanguages: ['fr'],
      lanes: [{ source: 'gazette', language: 'fr', partition: 'regular', state: 'partial',
        lastObservationAt: item.firstObservedAt, coverageThrough: null, runComplete: false, knownGapCount: 1 }] };
    const files: WorkspaceInboxFile[] = [{ ...base, coverage: fileCoverage },
      { ...base, id: 'unknown-file', title: 'Unknown coverage fixture', coverage: { ...fileCoverage, state: 'unknown', lanes: [] } }];
    const boundedCoverage: Pick<WorkspaceInbox, 'files' | 'fileCount' | 'filesTruncated' | 'coverageTruncated'> =
      { files, fileCount: 3, filesTruncated: true, coverageTruncated: true };
    const html = render(createElement(WorkspaceDigestPreview, {
      workspaceId, language, preview: { state: 'unavailable', groups: [], limit: 20, truncated: false, coverageLimited: true },
      coverage: boundedCoverage,
    }));
    expect(html).toContain(unavailable);
    expect(html).toContain(partial);
    expect(html).toContain(unknown);
    expect(html).toContain(limited);
    expect(html).toContain(bound);
    expect(html).not.toContain('No specific gap');
    expect(html).not.toContain('aucune lacune précise');
  });
});
