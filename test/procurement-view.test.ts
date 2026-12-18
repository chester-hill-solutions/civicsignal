import { readFile } from 'node:fs/promises';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { buildProcurementChains, publicCoverageFor, toChainPage, type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChain } from '../src/procurement/chain';
import { projectPublicChainPage } from '../src/procurement/public';
import {
  recordCopy, toProcurementRecordView, type ProcurementRecordView, type ProcurementRecordViewer, type RecordEvidenceView,
} from '../src/procurement/record-view';
import { PROCUREMENT_STALE_AFTER_HOURS } from '../src/procurement/stale';
import { toAwardHistory, toCoverageView, toPublicPageComponents, toWhoBlock, type ContractHistoryRow } from '../src/procurement/view';
import { normalizeForSearch } from '../src/text';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type Fixture = ChainInput & { label: string; organizations: Crosswalk };

const fixture = JSON.parse(await readFile(new URL('./fixtures/procurement/dnd-chain-input.json', import.meta.url), 'utf8')) as Fixture;
const AS_OF = '2026-12-04T23:59:59Z';

function key(value: string | null | undefined) {
  return value ? normalizeForSearch(value).replace(/[^a-z0-9]+/g, ' ').trim() : '';
}

function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) if (name) index.set(key(name), identity);
  }
  return (name) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

type ChainUiModule = {
  ProcurementRecordPage: (props: { view: ProcurementRecordView }) => ReactNode;
  EvidencePanel: (props: {
    evidence: RecordEvidenceView; copy: ProcurementRecordView['copy']; lang: ProcurementRecordView['lang'];
    onClose?: () => void;
  }) => ReactNode;
  EvidenceDrawer: (props: {
    open: boolean; evidence: RecordEvidenceView | null; copy: ProcurementRecordView['copy'];
    lang: ProcurementRecordView['lang']; onClose: () => void; returnFocus?: null;
  }) => ReactNode;
};
// The component is a .tsx module while this test is .ts; import it at runtime through Vite.
const chainUi = await vi.importActual('../services/home/app/procurement-chain.tsx') as ChainUiModule;

const resolver = resolverFrom(fixture.organizations);
const chains = buildProcurementChains(fixture, { asOf: AS_OF, resolver });
const byId = (id: string) => {
  const chain = chains.find(item => item.chainId === id);
  if (!chain) throw new Error('Missing chain ' + id);
  return chain;
};

describe('procurement public page components', () => {
  it('keeps buyer, contracting authority and end user separate in the Who block', () => {
    const who = toWhoBlock(byId('pchain:ws5656592668'));
    expect(who.roles.map(role => role.role)).toEqual(['buyer', 'contracting-authority', 'end-user']);
    expect(who.roles.find(role => role.role === 'buyer')?.organizations.map(org => org.id)).toEqual(['org:dnd']);
    expect(who.roles.find(role => role.role === 'contracting-authority')?.organizations.map(org => org.id)).toEqual(['org:pspc']);
    expect(who.roles.find(role => role.role === 'end-user')?.organizations.map(org => org.id)).toEqual(['org:dnd']);
    expect(who.conflictCount).toBe(0);
  });

  it('labels a disputed contracting authority instead of picking a winner', () => {
    const who = toWhoBlock(byId('pchain:30007432'));
    const authority = who.roles.find(role => role.role === 'contracting-authority');
    expect(authority?.organizations.map(org => org.id).sort()).toEqual(['org:dfo', 'org:dnd']);
    expect(authority?.conflict).toBe(true);
    expect(who.conflictCount).toBe(1);
  });

  it('renders "not stated" instead of inferring a buyer from the contracting authority', () => {
    const who = toWhoBlock(byId('pchain:w0107-275641'));
    expect(who.roles.find(role => role.role === 'buyer')?.stated).toBe(false);
    expect(who.roles.find(role => role.role === 'end-user')?.stated).toBe(false);
    expect(who.roles.find(role => role.role === 'contracting-authority')?.stated).toBe(true);
    expect(who.unstatedLabel.en).toBe('Not stated in the notice');
  });

  it('shows award history and no public proactive rows', () => {
    const history = toAwardHistory(byId('pchain:w8486-270966-a'));
    expect(history.awards).toHaveLength(9);
    expect(history.values).toHaveLength(1);
    expect(history.contractHistory.state).toBe('not-connected');
    expect(history.proactiveOmitted).toBe(true);
    expect(history.fin16Public).toBe(false);
    expect(JSON.stringify(history)).not.toContain('proactive-disclosure');
  });

  it('connects contract history only on an exact contract-number match', () => {
    const chain = byId('pchain:w8486-270966-a');
    const match: ContractHistoryRow = {
      contractNumber: chain.awards[0]!.contractNumber,
      title: 'Exact contract match',
      url: 'https://canadabuys.canada.ca/en/support/searching-award-notices-and-contract-history',
      retrievalDate: '2026-11-29',
      citation: chain.awards[0]!.citation,
    };
    const miss: ContractHistoryRow = { ...match, contractNumber: 'NOT-THIS-CONTRACT' };
    const history = toAwardHistory(chain, [match, miss]);
    expect(history.contractHistory.state).toBe('connected');
    expect(history.contractHistory.matches).toHaveLength(1);
    expect(history.contractHistory.matches[0]?.contractNumber).toBe(match.contractNumber);
  });

  it('states stale coverage, source dates, partial fields and the unstated timezone', () => {
    const coverage = toCoverageView(byId('pchain:w0107-275641'));
    expect(coverage.state).toBe('stale');
    expect(coverage.sourceDates.length).toBeGreaterThan(0);
    expect(coverage.partialFields.map(field => field.field)).toContain('end-user');
    const endUser = coverage.partialFields.find(field => field.field === 'end-user');
    expect(endUser?.source).toBe('canadabuys-tender');
    expect(endUser?.covered).toBeLessThan(endUser?.total ?? 0);
    expect(endUser?.note.en).toContain('tender editions');
    expect(coverage.closingTimeZone).toBe('not-stated');
    expect(coverage.sourceDates.some(source => source.sourceUrl.includes('proactive-contracts'))).toBe(false);
    expect(coverage.notes[0]?.en).toContain('2026-11-29');
  });

  it('says a not-observed record was not removed by the buyer', () => {
    const base = byId('pchain:w0107-275641');
    const observed = buildProcurementChains({
      ...fixture,
      observations: { [base.chainId]: { state: 'not-observed-in-import' } },
    }, { asOf: AS_OF, resolver }).find(chain => chain.chainId === base.chainId)!;
    const coverage = toCoverageView(observed);
    expect(coverage.observation.state).toBe('not-observed-in-import');
    expect(coverage.observation.removedByBuyer).toBe(false);
    expect(coverage.observation.note.en).toContain('not observed');
    expect(coverage.observation.note.en).toContain('does not mean the buyer removed it');
  });

  it('uses past tense and no countdown for a closed closing-date change', () => {
    const chain = byId('pchain:w8486-270882a');
    const page = toChainPage(chain);
    const view = toProcurementRecordView({
      page, ...toPublicPageComponents(chain), access: page.access, lang: 'en',
    });
    expect(view.latest?.consequence).toBe('Closing moved to Nov 23, 2026 (+56 days). The notice closed Nov 23, 2026.');
    expect(view.latest?.consequence).not.toMatch(/more days|fewer days/);
    expect(view.changes.find(change => change.field === 'closingAt')?.critical).toBe(true);
  });

  it('applies the fixed bid-critical list beyond closing date', () => {
    const requirementChain = byId('pchain:w6369-26-x006');
    const requirementPage = toChainPage(requirementChain);
    const requirementView = toProcurementRecordView({
      page: requirementPage, ...toPublicPageComponents(requirementChain), access: requirementPage.access, lang: 'en',
    });
    expect(requirementView.changes.find(change => change.field === 'title')?.critical).toBe(true);

    const nonCriticalChain = byId('pchain:ws5656592668');
    const nonCriticalPage = toChainPage(nonCriticalChain);
    const nonCriticalView = toProcurementRecordView({
      page: nonCriticalPage, ...toPublicPageComponents(nonCriticalChain), access: nonCriticalPage.access, lang: 'en',
    });
    expect(nonCriticalView.changes.find(change => change.field === 'noticeUrl')?.critical).toBe(false);
  });

  it('returns the three public components together', () => {
    const components = toPublicPageComponents(byId('pchain:ws5656592668'));
    expect(components.who.roles).toHaveLength(3);
    expect(components.awardHistory.fin16Public).toBe(false);
    expect(components.coverage.state).toBe('stale');
  });

  it('applies the FIN-16 filter to both the materialization and used source lists', () => {
    const chain = byId('pchain:s5463484');
    // The raw chain really does carry proactive receipts in both lists...
    expect(chain.coverage.sources.some(source => source.collection === 'federal-proactive-contracts')).toBe(true);
    expect(chain.coverage.usedSources?.some(source => source.collection === 'federal-proactive-contracts')).toBe(true);
    // ...and neither survives onto the public page.
    const page = toChainPage(chain);
    expect(page.coverage.sources.some(source => source.collection === 'federal-proactive-contracts')).toBe(false);
    expect(page.coverage.usedSources?.some(source => source.collection === 'federal-proactive-contracts')).toBe(false);
    const coverage = toCoverageView(chain);
    expect(coverage.sourceDates.some(source => source.sourceUrl.includes('proactive-contracts'))).toBe(false);
  });

  it('labels the record back link Procurement and points it at the public lookup, not sign-in', () => {
    const chain = byId('pchain:ws5656592668');
    const page = toChainPage(chain);
    const view = toProcurementRecordView({
      page, ...toPublicPageComponents(chain), access: page.access, lang: 'en',
    });
    const french = toProcurementRecordView({
      page, ...toPublicPageComponents(chain), access: page.access, lang: 'fr',
    });
    expect(view.copy.backToProcurement).toBe('Procurement');
    expect(recordCopy.fr.backToProcurement).toBe('Approvisionnement');
    expect(view.backHref).toBe('/procurement');
    expect(french.backHref).toBe('/procurement?lang=fr');
    expect(view.backHref).not.toContain('intent=');
    expect(view.backHref).not.toContain('#watch');
  });
});

describe('procurement record watch confirmation and Add to brief', () => {
  function recordView(options: {
    chainId?: string; lang?: 'en' | 'fr'; viewer?: ProcurementRecordViewer | null; from?: string | null;
  } = {}) {
    const chain = byId(options.chainId ?? 'pchain:ws5656592668');
    const page = toChainPage(chain);
    const data = {
      page, ...toPublicPageComponents(chain), access: page.access, lang: options.lang ?? 'en',
      ...(options.viewer !== undefined ? { viewer: options.viewer } : {}),
      ...(options.from ? { from: options.from } : {}),
    };
    return { view: toProcurementRecordView(data), chain, page };
  }

  it('confirms a signed-in watched chain and offers the watch and preselected Add-to-brief links', () => {
    const { view, chain, page } = recordView({
      lang: 'fr',
      viewer: { watched: true, workspaceId: 'ws 1', workspaceName: 'Équipe DND' },
    });
    const returnTo = page.canonical.path + '#watch';
    expect(view.watched?.workspaceId).toBe('ws 1');
    expect(view.watched?.workspaceName).toBe('Équipe DND');
    const watch = new URL(view.watched!.watchHref, 'https://civicsignal.test');
    expect(watch.pathname).toBe('/workspaces/ws%201/procurement');
    expect(watch.searchParams.get('lang')).toBe('fr');
    expect(watch.searchParams.get('returnTo')).toBe(returnTo);
    const brief = new URL(view.watched!.briefHref, 'https://civicsignal.test');
    expect(brief.pathname).toBe('/workspaces/ws%201/procurement/briefs/new');
    expect(brief.searchParams.get('add')).toBe(chain.chainId);
    expect(brief.searchParams.get('lang')).toBe('fr');
    expect(brief.searchParams.get('returnTo')).toBe(returnTo);

    const html = renderToStaticMarkup(createElement(chainUi.ProcurementRecordPage, { view }));
    expect(html).toContain('id="watch"');
    expect(html).toContain('data-procurement-watched="true"');
    expect(html).toContain('role="status"');
    expect(html).toContain(view.copy.watchedTitle);
    expect(html).toContain(view.copy.watchedNote);
    expect(html).toContain('Équipe DND');
    expect(html).toContain(view.copy.openWatch);
    expect(html).toContain(view.copy.addToBrief);
    expect(html).toContain('add=' + encodeURIComponent(chain.chainId));
    expect(html).toContain('aria-label="' + view.copy.addToBriefLabel(view.title) + '"');
  });

  it('shows no watched confirmation for anonymous or non-watched signed-in readers', () => {
    const anonymous = recordView().view;
    expect(anonymous.watched).toBeNull();
    const anonymousHtml = renderToStaticMarkup(createElement(chainUi.ProcurementRecordPage, { view: anonymous }));
    expect(anonymousHtml).not.toContain('data-procurement-watched');
    expect(anonymousHtml).not.toContain(anonymous.copy.watchedTitle);
    expect(anonymousHtml).not.toContain('>Add to brief<');

    const signedInNotWatching = recordView({
      viewer: { watched: false, workspaceId: null, workspaceName: null },
    }).view;
    expect(signedInNotWatching.watched).toBeNull();
    const notWatchingHtml = renderToStaticMarkup(createElement(chainUi.ProcurementRecordPage, { view: signedInNotWatching }));
    expect(notWatchingHtml).not.toContain('data-procurement-watched');
  });

  it('keeps EN/FR confirmation copy in parity and accessible', () => {
    expect(recordCopy.en.watchedTitle).toBeTruthy();
    expect(recordCopy.fr.watchedTitle).toBeTruthy();
    expect(recordCopy.en.watchedNote).toBeTruthy();
    expect(recordCopy.fr.watchedNote).toBeTruthy();
    expect(recordCopy.en.openWatch).toBeTruthy();
    expect(recordCopy.fr.openWatch).toBeTruthy();
    expect(recordCopy.en.addToBrief).toBeTruthy();
    expect(recordCopy.fr.addToBrief).toBeTruthy();
    expect(recordCopy.en.addToBriefLabel('Chain A')).toContain('Chain A');
    expect(recordCopy.fr.addToBriefLabel('Chaîne A')).toContain('Chaîne A');
    expect(recordCopy.en.watchedWorkspace('Policy')).toBe('Workspace: Policy');
    expect(recordCopy.fr.watchedWorkspace('Politique')).toBe('Espace de travail : Politique');
  });

  it('keeps the safe catalogue return context on backHref in either language', () => {
    const from = '/workspaces/ws1/procurement/alerts?lang=fr';
    const english = recordView({ lang: 'en', from }).view;
    const enBack = new URL(english.backHref, 'https://civicsignal.test');
    expect(enBack.pathname).toBe('/procurement');
    expect(enBack.searchParams.get('from')).toBe(from);
    expect(enBack.searchParams.has('intent')).toBe(false);
    expect(enBack.searchParams.has('returnTo')).toBe(false);
    const french = recordView({ lang: 'fr', from: 'https://evil.test' }).view;
    expect(french.backHref).toBe('/procurement?lang=fr');
  });
});

describe('procurement serve-time stale threshold (shared 24h, recomputed at serve)', () => {
  const DATA_THROUGH = '2026-12-04T00:00:00Z';

  // A stored chain whose frozen coverage_json deliberately disagrees with
  // the serve-time recomputation: stored age/state/threshold are the old
  // divergent values, the stored source timestamps are the control.
  function servedChain(storedState: ProcurementChain['coverage']['state'], storedAgeHours: number, partial: boolean): ProcurementChain {
    const base = byId('pchain:w0107-275641');
    return {
      ...base,
      coverage: {
        ...base.coverage,
        asOf: '2026-12-01T00:00:00Z',
        ageHours: storedAgeHours,
        staleAfterHours: 48,
        state: storedState,
        sources: base.coverage.sources.map(source => ({ ...source, observedAt: DATA_THROUGH })),
        usedSources: base.coverage.usedSources?.map(source => ({ ...source, observedAt: DATA_THROUGH })),
        fields: base.coverage.fields.map(field => ({
          ...field,
          covered: partial ? Math.max(0, field.total - 1) : field.total,
        })),
      },
    };
  }

  it('uses the single shared 24h threshold in built and served coverage', () => {
    expect(PROCUREMENT_STALE_AFTER_HOURS).toBe(24);
    expect(byId('pchain:w0107-275641').coverage.staleAfterHours).toBe(PROCUREMENT_STALE_AFTER_HOURS);
    expect(toCoverageView(servedChain('current', 1, false), '2026-12-04T01:00:00Z').staleAfterHours)
      .toBe(PROCUREMENT_STALE_AFTER_HOURS);
  });

  it('renders fresh just under the boundary (23h59m) at serve time', () => {
    const coverage = toCoverageView(servedChain('stale', 999, false), '2026-12-04T23:59:00Z');
    expect(coverage.state).toBe('current');
    expect(coverage.ageHours).toBeLessThanOrEqual(PROCUREMENT_STALE_AFTER_HOURS);
  });

  it('renders fresh at exactly 24h (stale iff age > 24h)', () => {
    const coverage = toCoverageView(servedChain('stale', 999, false), '2026-12-05T00:00:00Z');
    expect(coverage.state).toBe('current');
    expect(coverage.ageHours).toBe(24);
  });

  it('renders stale just over the boundary (24h01m) even when stored coverage says fresh', () => {
    const coverage = toCoverageView(servedChain('current', 1, false), '2026-12-05T00:01:00Z');
    expect(coverage.state).toBe('stale');
    expect(coverage.staleAfterHours).toBe(PROCUREMENT_STALE_AFTER_HOURS);
  });

  it('renders stale at 25h with the recomputed age, overriding a young frozen age', () => {
    const coverage = toCoverageView(servedChain('current', 1, false), '2026-12-05T01:00:00Z');
    expect(coverage.state).toBe('stale');
    expect(coverage.ageHours).toBe(25);
  });

  it('does not let a stored stale state stick when the recomputed age is fresh', () => {
    const coverage = toCoverageView(servedChain('stale', 500, false), '2026-12-04T01:00:00Z');
    expect(coverage.state).toBe('current');
    expect(coverage.ageHours).toBe(1);
  });

  it('keeps partial as a separate flag, independent of the stale recomputation', () => {
    const freshPartial = toCoverageView(servedChain('stale', 500, true), '2026-12-04T01:00:00Z');
    expect(freshPartial.state).toBe('partial');
    expect(freshPartial.partialFields.map(field => field.field)).toContain('end-user');

    const stalePartial = toCoverageView(servedChain('current', 1, true), '2026-12-05T01:00:00Z');
    expect(stalePartial.state).toBe('stale');
    expect(stalePartial.partialFields.map(field => field.field)).toContain('end-user');
  });

  it('sources the record stale copy from the same constant', () => {
    expect(recordCopy.en.staleReason).toBe(`More than ${PROCUREMENT_STALE_AFTER_HOURS} hours old. Closing dates may have moved.`);
    expect(recordCopy.fr.staleReason).toBe(`Plus de ${PROCUREMENT_STALE_AFTER_HOURS} heures. Les dates de clôture peuvent avoir changé.`);
  });

  it('serves the recomputed state through the chain page and record view', () => {
    const chain = servedChain('current', 1, false);
    const now = '2026-12-05T01:00:00Z';
    expect(publicCoverageFor(chain.coverage, now).state).toBe('stale');
    const page = toChainPage(chain);
    expect(page.chain.coverage.state).toBe('stale');
    expect(page.chain.coverage.staleAfterHours).toBe(PROCUREMENT_STALE_AFTER_HOURS);
    const view = toProcurementRecordView({
      page, ...toPublicPageComponents(chain, [], now), access: page.access, lang: 'en',
    });
    expect(view.coverage.stateKey).toBe('stale');
    expect(view.copy.staleReason).toContain('24 hours');
  });
});

describe('procurement evidence drawer', () => {
  function publicRecordView(chainId: string, lang: 'en' | 'fr' = 'en') {
    const chain = byId(chainId);
    const page = toChainPage(chain);
    const projection = projectPublicChainPage(page);
    const data = { ...projection, ...toPublicPageComponents(chain), access: page.access, lang };
    return { data, view: toProcurementRecordView(data) };
  }

  it('derives evidence drawer views with matching IDs, receipts, edition context and gaps', () => {
    const { data, view } = publicRecordView('pchain:w8486-270966-a');
    const traceability = data.traceability;
    if (!traceability) throw new Error('Missing traceability projection');
    expect(view.evidence).toHaveLength(view.citations.length);
    for (const item of view.evidence) {
      const source = traceability.evidence.find(candidate => candidate.evidenceId === item.evidenceId);
      expect(source).toBeDefined();
      expect(item.recordId).toBe(source?.sourceRecordId);
      expect(item.receiptUrl).toBe(source?.receipt.sourceUrl);
      expect(item.receiptHash).toBe(source?.receipt.sha256);
      expect(item.retrievedIso).toBe(source?.receipt.observedAt);
      expect(item.fieldPath).toBeNull();
      expect(item.locator).toBeNull();
      expect(item.gaps.map(gap => gap.code)).toContain('source-field-and-row-locator-not-retained');
      expect(item.gaps[0]?.note).toContain('row locator');
      expect(item.supportedFacts.length).toBeGreaterThan(0);
      for (const fact of item.supportedFacts) expect(source?.factIds).toContain(fact.factId);
      expect(view.citations[item.citationIndex - 1]?.evidenceId).toBe(item.evidenceId);
    }
    const withEdition = view.evidence.find(item => item.edition);
    expect(withEdition?.edition?.referenceNumber).toBeTruthy();
    expect(withEdition?.edition?.amendmentNumber).toBeTruthy();
    expect(withEdition?.edition?.publishedLabel).toBeTruthy();
    expect(view.evidence.some(item => item.attribution?.includes('CanadaBuys')
      && item.licence?.includes('Open Government Licence'))).toBe(true);
  });

  it('renders accessible Evidence controls and keeps inline citation anchors resolvable signed-out', () => {
    const { view } = publicRecordView('pchain:w8486-270966-a');
    const html = renderToStaticMarkup(createElement(chainUi.ProcurementRecordPage, { view }));
    const anchors = [...html.matchAll(/href="#citation-(\d+)"/g)].map(match => match[1]);
    expect(anchors.length).toBeGreaterThan(0);
    for (const n of new Set(anchors)) expect(html).toContain(`id="citation-${n}"`);
    expect(html).toContain('class="proc-cite"');
    expect(html).toContain('class="proc-evidence-open"');
    for (const item of view.evidence) expect(html).toContain(`data-evidence-id="${item.evidenceId}"`);
    expect(html).toMatch(/aria-haspopup="dialog"/);
    expect(html).toContain(`aria-label="Evidence 1: ${view.citations[0]?.source}"`);
    expect(html).not.toMatch(/token=|session=/i);
    expect(html).toContain('class="proc-evidence-sheet"');
    expect(html).toContain('aria-labelledby="proc-evidence-title"');
    expect(html).toContain('data-proc-evidence-drawer');
  });

  it('renders the evidence panel with provenance, edition, licence, gaps and copyable citation in EN and FR', () => {
    const { view } = publicRecordView('pchain:w8486-270966-a');
    const evidence = view.evidence.find(item => item.edition) ?? view.evidence[0]!;
    const en = renderToStaticMarkup(createElement(chainUi.EvidencePanel, {
      evidence, copy: view.copy, lang: 'en',
    }));
    for (const text of [
      view.copy.evidenceKicker, view.copy.evidenceSource, view.copy.evidenceRecordId, view.copy.evidenceEdition,
      view.copy.evidenceSupportedFacts, view.copy.evidenceLanguage, view.copy.evidenceRetrieved,
      view.copy.evidenceReceiptFile, view.copy.evidenceReceiptHash, view.copy.evidenceOfficialUrl,
      view.copy.openOfficialSource, view.copy.viewAllSources, view.copy.copyEvidenceCitation,
      view.copy.evidenceGaps, view.copy.fieldLocatorUnavailable,
      evidence.recordId, evidence.receiptHash, evidence.officialUrl, evidence.receiptUrl,
      evidence.supportedFacts[0]!.label,
    ]) expect(en).toContain(text);
    expect(en).toContain('href="#proc-citations"');

    const { view: frView } = publicRecordView('pchain:w8486-270966-a', 'fr');
    const frEvidence = frView.evidence.find(item => item.evidenceId === evidence.evidenceId) ?? frView.evidence[0]!;
    const fr = renderToStaticMarkup(createElement(chainUi.EvidencePanel, {
      evidence: frEvidence, copy: frView.copy, lang: 'fr',
    }));
    for (const text of [
      'Preuves', 'Fermer', 'Ouvrir la source officielle', 'Voir toutes les sources',
      'Copier la citation avec l’ancre', 'Lacunes',
      'Le champ source et le repère de ligne ne sont pas conservés dans cet instantané.',
    ]) expect(fr).toContain(text);
  });

  it('surfaces non-contract fact gaps honestly with no invented locators, FIN-16 or contact fields', () => {
    const { view } = publicRecordView('pchain:w8486-270966-a');
    const html = renderToStaticMarkup(createElement(chainUi.ProcurementRecordPage, { view }));
    expect(html).toContain('Known evidence gaps');
    expect(html).toContain('The source field and row locator are not retained in this snapshot.');
    expect(html).toContain('The derivation rule version is not retained in this snapshot.');
    expect(html).toContain('Applies to:');
    expect(view.evidenceGaps.some(gap => gap.code === 'derivation-rule-version-not-retained')).toBe(true);
    expect(view.evidence.every(item => item.fieldPath === null && item.locator === null)).toBe(true);
    const serialized = JSON.stringify(view.evidence);
    expect(serialized).not.toMatch(/proactive-disclosure|federal-proactive-contracts|d8f85d91|contact|email|phone/i);
    expect(html).not.toMatch(/proactive-disclosure|federal-proactive-contracts|d8f85d91/i);
    const panel = renderToStaticMarkup(createElement(chainUi.EvidencePanel, {
      evidence: view.evidence[0]!, copy: view.copy, lang: 'en',
    }));
    expect(panel).not.toMatch(/org:dnd|org:pspc|GEDS|contact|email|phone|proactive/i);
  });

  it('wires Escape, backdrop close, modal focus and return focus, with a phone sheet and desktop side panel', async () => {
    const source = await readFile(new URL('../services/home/app/procurement-chain.tsx', import.meta.url), 'utf8');
    expect(source).toContain('dialog.showModal()');
    expect(source).toContain('closeRef.current?.focus()');
    expect(source).toContain('onCancel={event => { event.preventDefault(); close(); }}');
    expect(source).toContain('event.target === dialogRef.current');
    expect(source).toContain('returnFocus?.focus({ preventScroll: true })');
    const css = await readFile(new URL('../services/home/app/procurement.css', import.meta.url), 'utf8');
    expect(css).toContain('.proc-evidence-sheet');
    expect(css).toContain('block-size: 100dvh');
    expect(css).toContain('@media (max-width: 767px)');
    expect(css).toContain('.proc-evidence-sheet { inline-size: 100%;');
    expect(css).toContain('inline-size: min(400px, 100%)');
    const { view } = publicRecordView('pchain:w8486-270966-a');
    const drawer = renderToStaticMarkup(createElement(chainUi.EvidenceDrawer, {
      open: false, evidence: null, copy: view.copy, lang: 'en', onClose: () => {}, returnFocus: null,
    }));
    expect(drawer).toContain('class="proc-evidence-sheet"');
    expect(drawer).toContain('aria-labelledby="proc-evidence-title"');
    expect(drawer).toContain('data-proc-evidence-drawer');
  });
});
