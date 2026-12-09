import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { buildProcurementChains, publicCoverageFor, toChainPage, type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChain } from '../src/procurement/chain';
import { recordCopy, toProcurementRecordView } from '../src/procurement/record-view';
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