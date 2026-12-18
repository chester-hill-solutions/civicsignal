import { readFile } from 'node:fs/promises';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  buildCitedBrief, buildProcurementChains, buildWatchView, toChainListItem, toChainPage,
  type ChainInput, type OrganizationIdentity, type OrganizationResolver,
} from '../src/procurement/chain';
import {
  recordCopy, toProcurementRecordView, type ProcurementRecordView,
} from '../src/procurement/record-view';
import { projectPublicChainPage } from '../src/procurement/public';
import { toPublicPageComponents } from '../src/procurement/view';
import { normalizeForSearch } from '../src/text';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

function key(value: string | null | undefined) {
  return value ? normalizeForSearch(value).replace(/[^a-z0-9]+/g, ' ').trim() : '';
}
function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) if (name) index.set(key(name), identity);
  }
  return name => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

const fixture = JSON.parse(await readFile(new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url), 'utf8')) as Fixture;
const chains = buildProcurementChains(fixture, { asOf: '2026-12-04T23:59:59Z', resolver: resolverFrom(fixture.organizations) });
const byId = (chainId: string) => {
  const chain = chains.find(item => item.chainId === chainId);
  if (!chain) throw new Error('Missing fixture chain ' + chainId);
  return chain;
};

const entryUi = await vi.importActual('../services/home/app/routes/procurement-entry.tsx') as {
  ProcurementCatalogueResults: (props: {
    lang: 'en' | 'fr'; query: string; organization: string | null; sort: 'active' | 'closing' | 'changed';
    page: number; from: string | null; limit: number; total: number; nextOffset: number | null;
    items: ReturnType<typeof toChainListItem>[];
  }) => ReactNode;
  OrganizationFilterError: (props: { lang: 'en' | 'fr'; value: string | null; retryHref: string }) => ReactNode;
};
const watchUi = await vi.importActual('../services/home/app/workspace-procurement.tsx') as {
  ProcurementWatchPage: (props: {
    view: ReturnType<typeof buildWatchView>; lang: 'en' | 'fr'; workspaceId: string;
    returnTo: string | null; scope: 'pursuit' | 'alerts' | 'organization';
  }) => ReactNode;
  ProcurementStoreSurface: (props: {
    state: 'not-migrated' | 'not-connected' | null; lang: 'en' | 'fr'; workspaceId: string | null;
    returnTo: string | null; retryHref: string;
  }) => ReactNode;
};
const recordUi = await vi.importActual('../services/home/app/procurement-chain.tsx') as {
  ProcurementRecordPage: (props: { view: ProcurementRecordView }) => ReactNode;
  EvidencePanel: (props: {
    evidence: ProcurementRecordView['evidence'][number]; copy: ProcurementRecordView['copy'];
    lang: ProcurementRecordView['lang'];
  }) => ReactNode;
};
const briefBuilderRoute = await vi.importActual('../services/home/app/routes/workspace-procurement-brief.tsx') as {
  BriefBuilderPage: (props: {
    loaderData: {
      chains: { chainId: string; title: { en: string; fr: string }; action: { label: { en: string; fr: string } } }[];
      watchedChains: { chainId: string; title: { en: string; fr: string }; action: { label: { en: string; fr: string } } }[];
      addedChain: { chainId: string; title: { en: string; fr: string }; action: { label: { en: string; fr: string } } } | null;
      selected: string[]; query: string; page: number; pageSize: number; total: number; pageCount: number;
      lang: 'en' | 'fr'; workspaceId: string; returnTo: string | null; path: string;
    };
    actionData?: { error?: 'title' | 'chains' } | null;
  }) => ReactNode;
};
const publicBriefRoute = await vi.importActual('../services/home/app/routes/procurement-brief-public.tsx') as {
  PublicBriefBody: (props: { brief: ReturnType<typeof buildCitedBrief>; lang: 'en' | 'fr'; footer?: ReactNode }) => ReactNode;
};

function renderBriefPage(loaderData: Parameters<typeof briefBuilderRoute.BriefBuilderPage>[0]['loaderData'], actionData?: { error?: 'title' | 'chains' }) {
  const path = loaderData.path;
  const router = createMemoryRouter(
    [{ path, element: createElement(briefBuilderRoute.BriefBuilderPage, { loaderData, actionData }) }],
    { initialEntries: [path] },
  );
  try {
    return renderToStaticMarkup(createElement(RouterProvider, { router }));
  } finally {
    router.dispose();
  }
}

describe('procurement catalogue UX', () => {
  const item = toChainListItem(byId('pchain:w0107-275641'));
  const from = '/workspaces/ws%201/procurement?lang=fr';

  it('shows action verdict, coverage state, result range and accessible pagination that preserve context', () => {
    const html = renderToStaticMarkup(createElement(entryUi.ProcurementCatalogueResults, {
      lang: 'fr', query: 'radar', organization: 'org:pspc', sort: 'closing', page: 2, from,
      limit: 25, total: 60, nextOffset: 50, items: [item],
    }));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('Affichage de 26 à 26 sur 60');
    expect(html).toContain('Page 2 sur 3');
    expect(html).toContain(item.actionVerdict.label.fr);
    expect(html).toContain('rounded-full');
    expect(html).toContain(recordCopy.fr.states[item.coverageState]);
    // Record link keeps language and the safe from context.
    expect(html).toContain('/fr/record/' + encodeURIComponent(item.chainId) + '?from=' + encodeURIComponent(from));
    // Clear filters keeps language and from, drops q/organization/page.
    const clearMatch = /data-proc-clear-filters[^>]*href="([^"]+)"/u.exec(html);
    expect(clearMatch).not.toBeNull();
    const clear = new URL(clearMatch![1]!.replaceAll('&amp;', '&'), 'https://civicsignal.test');
    expect(clear.pathname).toBe('/procurement');
    expect(clear.searchParams.get('lang')).toBe('fr');
    expect(clear.searchParams.get('from')).toBe(from);
    expect(clear.searchParams.has('q')).toBe(false);
    expect(clear.searchParams.has('organization')).toBe(false);
    expect(clear.searchParams.has('page')).toBe(false);
    // Pagination links preserve active filters and use rel prev/next.
    expect(html).toContain('aria-label="Pages des dossiers"');
    expect(html).toContain('rel="prev"');
    expect(html).toContain('rel="next"');
    const prev = /rel="prev" href="([^"]+)"/u.exec(html);
    expect(prev).not.toBeNull();
    const prevUrl = new URL(prev![1]!.replaceAll('&amp;', '&'), 'https://civicsignal.test');
    expect(prevUrl.searchParams.get('q')).toBe('radar');
    expect(prevUrl.searchParams.get('organization')).toBe('org:pspc');
    expect(prevUrl.searchParams.get('sort')).toBe('closing');
    expect(prevUrl.searchParams.has('page')).toBe(false);
    expect(prevUrl.searchParams.get('from')).toBe(from);
  });

  it('offers a clear way out of empty, filtered-empty and out-of-range pages', () => {
    const filteredEmpty = renderToStaticMarkup(createElement(entryUi.ProcurementCatalogueResults, {
      lang: 'en', query: 'zzz', organization: null, sort: 'active', page: 1, from: null,
      limit: 25, total: 0, nextOffset: null, items: [],
    }));
    expect(filteredEmpty).toContain('No records match these filters.');
    expect(filteredEmpty).toContain('Try a broader search, another organization, or clear the filters.');
    expect(filteredEmpty).toContain('href="/procurement">Clear search and filters</a>');

    const catalogueEmpty = renderToStaticMarkup(createElement(entryUi.ProcurementCatalogueResults, {
      lang: 'en', query: '', organization: null, sort: 'active', page: 1, from: null,
      limit: 25, total: 0, nextOffset: null, items: [],
    }));
    expect(catalogueEmpty).toContain('No procurement records are published yet.');
    expect(catalogueEmpty).not.toContain('No records match these filters.');

    const outOfRange = renderToStaticMarkup(createElement(entryUi.ProcurementCatalogueResults, {
      lang: 'en', query: '', organization: null, sort: 'active', page: 4, from: null,
      limit: 25, total: 60, nextOffset: null, items: [],
    }));
    expect(outOfRange).toContain('There are no records on this page.');
    expect(outOfRange).toContain('Back to page 1');
    expect(outOfRange).toContain('href="/procurement"');
  });

  it('preserves current filters on the organization-filter retry link and keeps the alert role', () => {
    const html = renderToStaticMarkup(createElement(entryUi.OrganizationFilterError, {
      lang: 'fr', value: 'org:pspc',
      retryHref: '/procurement?lang=fr&q=radar&organization=org%3Apspc&sort=closing&from=%2Fworkspaces%2Fws1%2Fprocurement',
    }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('name="organization" value="org:pspc"');
    expect(html).toContain('href="/procurement?lang=fr&amp;q=radar&amp;organization=org%3Apspc&amp;sort=closing&amp;from=%2Fworkspaces%2Fws1%2Fprocurement"');
    expect(html).toContain('Recharger');
  });
});

describe('procurement record and evidence UX', () => {
  function viewFor(chainId: string, lang: 'en' | 'fr' = 'en') {
    const chain = byId(chainId);
    const page = toChainPage(chain);
    const projection = projectPublicChainPage(page);
    const data = { ...projection, ...toPublicPageComponents(chain), access: page.access, lang };
    return toProcurementRecordView(data);
  }

  it('labels repeated source links and announces copy outcomes in both languages', () => {
    const view = viewFor('pchain:w8486-270966-a');
    const html = renderToStaticMarkup(createElement(recordUi.ProcurementRecordPage, { view }));
    const citation = view.citations[0]!;
    expect(html).toContain('aria-label="View source: ' + citation.source + ' ' + citation.recordId + '"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-copy-state="idle"');
    expect(recordCopy.en.copyFailed).toContain('Copy failed');
    expect(recordCopy.fr.copyFailed).toContain('Copie impossible');
    expect(recordCopy.en.copyFailed).not.toBe(recordCopy.fr.copyFailed);
  });

  it('keeps evidence copy feedback accessible and the close/citation actions intact', () => {
    const view = viewFor('pchain:w8486-270966-a');
    const evidence = view.evidence[0]!;
    const html = renderToStaticMarkup(createElement(recordUi.EvidencePanel, {
      evidence, copy: view.copy, lang: 'en',
    }));
    expect(html).toContain('class="proc-evidence-copy"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('data-copy-state="idle"');
    expect(html).toContain('href="#proc-citations"');
    expect(html).toContain('Evidence [1] · ' + evidence.source);
  });

  it('hardens long procurement strings against narrow mobile overflow', async () => {
    const css = await readFile(new URL('../services/home/app/procurement.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.proc-record \{[^}]*overflow-wrap: anywhere;/u);
    expect(css).toMatch(/\.proc-title \{[^}]*overflow-wrap: anywhere;/u);
    expect(css).toMatch(/\.proc-watch-page \{[^}]*overflow-wrap: anywhere;/u);
    expect(css).toMatch(/\.proc-evidence-head h2 \{[^}]*overflow-wrap: anywhere;/u);
    expect(css).toContain('.proc-watch-nav a[aria-current=\'page\']');
  });
});

describe('procurement watch UX', () => {
  const chain = byId('pchain:w0107-275641');
  const view = buildWatchView([chain], {
    scope: 'pursuit', since: '2026-01-01', now: '2026-12-05T00:00:00Z', limit: 50, watchedCount: 1,
  });

  it('localizes nav/rail labels, marks the current view and links back to pursuit watch', () => {
    const html = renderToStaticMarkup(createElement(watchUi.ProcurementWatchPage, {
      view, lang: 'fr', workspaceId: 'ws 1', returnTo: '/fr/record/pchain%3Aw0107-275641#watch', scope: 'pursuit',
    }));
    expect(html).toContain('aria-label="Vues de la veille des approvisionnements"');
    expect(html).toContain('aria-label="Contexte de la veille"');
    expect(html).toContain('aria-current="page"');
    const pursuit = html.match(/<a href="([^"]+)" aria-current="page">Veille de poursuite<\/a>/) ?? null;
    expect(pursuit).not.toBeNull();
    expect(pursuit![1]).toContain('/workspaces/ws%201/procurement');
    expect(html).toContain('aria-label="Voir la source: Armoire de désinfection');
    // Alerts and organization views are reachable alongside pursuit watch.
    expect(html).toContain('/procurement/alerts');
    expect(html).toContain('/procurement/organization');
    expect(html).toContain('/procurement/briefs/new');
  });

  it('marks the alerts view current when alerts is open and keeps the empty state actionable', () => {
    const alerts = buildWatchView([], {
      scope: 'pursuit', now: '2026-12-05T00:00:00Z', limit: 50, watchedCount: 0,
    });
    const html = renderToStaticMarkup(createElement(watchUi.ProcurementWatchPage, {
      view: alerts, lang: 'en', workspaceId: 'ws 1', returnTo: null, scope: 'alerts',
    }));
    expect(html).toContain('data-watch-empty-state="nothing-watched"');
    expect(html).toMatch(/<a href="[^"]+\/procurement\/alerts" aria-current="page">In-app alerts<\/a>/u);
    expect(html).toContain('aria-label="Procurement watch views"');
  });

  it('keeps retry and navigation available on the store outage surface in both languages', () => {
    const html = renderToStaticMarkup(createElement(watchUi.ProcurementStoreSurface, {
      state: 'not-migrated', lang: 'fr', workspaceId: 'ws 1',
      returnTo: '/fr/record/pchain%3Aw0107-275641#watch',
      retryHref: '/workspaces/ws%201/procurement?lang=fr',
    }));
    expect(html).toContain('data-procurement-store-state="not-migrated"');
    expect(html).toContain('href="/workspaces/ws%201/procurement?lang=fr"');
    expect(html).toContain('Réessayer');
    expect(html).toContain('Veille des approvisionnements');
    expect(html).toContain('Ouvrir la fiche d’où vous venez');
    expect(html).not.toContain('DND');
  });
});

describe('procurement brief builder UX', () => {
  const option = (chainId: string, label = chainId) => ({
    chainId, title: { en: 'Title ' + label, fr: 'Titre ' + label },
    action: { label: { en: 'Act ' + label, fr: 'Agir ' + label } },
  });
  const baseData: Parameters<typeof briefBuilderRoute.BriefBuilderPage>[0]['loaderData'] = {
    chains: [option('pchain:page')], watchedChains: [option('pchain:watched')], addedChain: option('pchain:added'),
    selected: [], query: '', page: 1, pageSize: 20, total: 1, pageCount: 1,
    lang: 'en', workspaceId: 'ws', returnTo: null, path: '/workspaces/ws/procurement/briefs/new',
  };

  it('explains pinned chains, hidden selections and the maximum-selection limit', () => {
    const selected = Array.from({ length: 10 }, (_, index) => 'pchain:s' + index);
    const html = renderBriefPage({
      ...baseData, selected, query: 'alpha', total: 0, pageCount: 1, chains: [],
    });
    expect(html).toContain('Maximum of 10 chains selected. Deselect one to add another.');
    expect(html).toContain('10 selected chains are not on this page; they stay selected.');
    expect(html).toContain('Added from the record you came from and selected automatically.');
    expect(html).toContain('Your watched chains stay selectable on every page.');
    expect(html).toContain('No chains match “alpha”.');
    expect(html).toContain('id="brief-selection-limit"');
  });

  it('links disabled unchecked chains to the limit rationale when the selection is full', () => {
    const selected = Array.from({ length: 10 }, (_, index) => 'pchain:s' + index);
    const html = renderBriefPage({
      ...baseData, selected,
    });
    const pageCheckbox = /<input[^>]*name="chainIds"[^>]*value="pchain:page"[^>]*>/u.exec(html)?.[0] ?? '';
    expect(pageCheckbox).toContain('disabled=""');
    expect(pageCheckbox).toContain('aria-describedby="brief-selection-limit"');
  });

  it('shows title and chain validation next to the field they belong to', () => {
    const titleError = renderBriefPage({ ...baseData, selected: [] }, { error: 'title' });
    expect(titleError).toContain('id="brief-title"');
    expect(titleError).toContain('aria-invalid="true"');
    expect(titleError).toContain('aria-describedby="brief-title-error"');
    expect(titleError).toContain('id="brief-title-error"');
    expect(titleError).toContain('Enter a brief title.');

    const chainError = renderBriefPage({
      ...baseData, selected: ['pchain:a', 'pchain:b'], total: 0, chains: [],
    }, { error: 'chains' });
    expect(chainError).toContain('id="brief-chains-error"');
    expect(chainError).toContain('Select at least 3 chains.');
  });

  it('keeps French search, hidden-selection and full-selection copy in parity', () => {
    const selected = Array.from({ length: 10 }, (_, index) => 'pchain:s' + index);
    const html = renderBriefPage({
      ...baseData, lang: 'fr', selected, query: 'alpha', chains: [], total: 0,
    });
    expect(html).toContain('Maximum de 10 chaînes sélectionnées. Désélectionnez-en une pour en ajouter une autre.');
    expect(html).toContain('10 chaînes sélectionnées ne sont pas sur cette page; elles restent sélectionnées.');
    expect(html).toContain('Ajoutée depuis la fiche d’où vous venez et sélectionnée automatiquement.');
    expect(html).toContain('Aucune chaîne ne correspond à « alpha ».');
  });
});

describe('public procedure brief UX', () => {
  const brief = buildCitedBrief(chains, {
    briefId: 'brief-ux-1',
    title: 'Procurement UX brief',
    chainIds: chains.slice(0, 3).map(chain => chain.chainId),
    preparedBy: { seat: 'capture', name: 'Test Seat' },
  }, '2026-12-04T12:00:00Z');

  it('makes the action, latest change, coverage context and citations readable', () => {
    const html = renderToStaticMarkup(createElement(publicBriefRoute.PublicBriefBody, {
      brief, lang: 'en', footer: createElement('p', null, 'Catalogue as of Dec 4, 2026'),
    }));
    expect(html).toContain('Cited procurement brief');
    expect(html).toContain('Latest change:');
    expect(html).toContain('Coverage:');
    expect(html).toContain('Data through');
    expect(html).toContain('aria-label="Citation 1:');
    expect(html).toContain('Source receipts');
    expect(html).toContain('Catalogue as of Dec 4, 2026');
    const firstChain = brief.chains[0]!;
    expect(html).toContain(firstChain.action.label.en);
    expect(html).toContain('href="' + firstChain.url + '"');
  });

  it('keeps the public brief chrome in French without changing the artifact content', () => {
    const html = renderToStaticMarkup(createElement(publicBriefRoute.PublicBriefBody, {
      brief, lang: 'fr',
    }));
    expect(html).toContain('Note d’approvisionnement citée');
    expect(html).toContain('Dernière modification:');
    expect(html).toContain('Couverture:');
    expect(html).toContain('aria-label="Référence 1 :');
    expect(html).toContain('Reçus de source');
    expect(html).not.toContain('Latest change:');
    expect(brief.chains.map(chain => chain.chainId)).toEqual(chains.slice(0, 3).map(chain => chain.chainId));
  });
});
