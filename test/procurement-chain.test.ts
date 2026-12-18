import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  buildCitedBrief, buildProcurementChains, canonicalPath, chainCoverageSchema, chainPageSchema, citedBriefSchema, coverageDataThrough,
  buildWatchView, chainIdFor, materializationSourcesLabel, PROCUREMENT_STALE_AFTER_HOURS, procurementChainSchema, publicCoverageFor, selectChains, toAlertLine, toChainPage, toOrganizationWatch, watchActionDisplay,
  type ChainInput, type OrganizationIdentity, type OrganizationResolver, type ProcurementChange, type SourceReceipt,
  type TenderNoticeInput,
} from '../src/procurement/chain';
import { toProcurementRecordView } from '../src/procurement/record-view';
import { toPublicPageComponents } from '../src/procurement/view';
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

const receipt: SourceReceipt = {
  collection: 'fixture', sourceUrl: 'https://example.invalid/fixture.csv',
  sha256: 'a'.repeat(64), bytes: 1, observedAt: '2026-12-04T00:00:00Z', cadence: 'unknown',
};

type NoticeOptions = {
  ref: string; sol: string; published: string; closing: string; status?: string;
  type?: string; authority?: string; endUser?: string[]; title?: string;
};

function notice(options: NoticeOptions): TenderNoticeInput {
  return {
    referenceNumber: options.ref,
    amendmentNumber: '001',
    solicitationNumber: options.sol || null,
    titleEn: options.title ?? 'Synthetic test notice',
    titleFr: 'Avis de test synthétique',
    publishedAt: options.published,
    closingAt: options.closing.includes('T') ? options.closing : options.closing + 'T14:00:00',
    amendedAt: null,
    statusEn: options.status ?? 'Open',
    statusFr: null,
    authorityNameEn: options.authority ?? 'Department of National Defence (DND)',
    authorityNameFr: null,
    noticeTypeEn: options.type ?? 'Request for Proposal',
    noticeTypeFr: null,
    noticeUrlEn: null,
    noticeUrlFr: null,
    sourceUrl: receipt.sourceUrl,
    endUserNamesEn: options.endUser ?? [],
    endUserNamesFr: [],
  };
}

function award(options: { ref: string; sol: string; contract: string; awarded: string; value: string; authority?: string }) {
  return {
    referenceNumber: options.ref,
    amendmentNumber: '001',
    solicitationNumber: options.sol,
    titleEn: 'Synthetic test notice',
    titleFr: null,
    publishedAt: options.awarded,
    awardedAt: options.awarded,
    contractNumber: options.contract,
    totalValue: options.value,
    amount: '0',
    currency: 'CAD',
    authorityNameEn: options.authority ?? 'Department of National Defence (DND)',
    authorityNameFr: null,
    sourceUrl: receipt.sourceUrl,
  };
}

function synthetic(tenders: ReturnType<typeof notice>[], awards: ReturnType<typeof award>[] = []): ChainInput {
  return {
    observedAt: AS_OF,
    receipts: [receipt],
    tenderNotices: tenders,
    awardNotices: awards,
    proactiveContracts: [],
    contractHistoryState: 'outside-inventory',
  };
}

function buildSynthetic(tenders: ReturnType<typeof notice>[], awards: ReturnType<typeof award>[] = []) {
  return buildProcurementChains(synthetic(tenders, awards), { asOf: AS_OF, resolver });
}

describe('procurement chain read model — milestone 1', () => {
  it('builds every fixture chain against the strict contract', () => {
    expect(fixture.label).toContain('retained CanadaBuys');
    expect(fixture.receipts.every(receipt => /^[a-f0-9]{64}$/.test(receipt.sha256))).toBe(true);
    expect(chains).toHaveLength(15);
    for (const chain of chains) procurementChainSchema.parse(chain);
    for (const chain of chains) chainPageSchema.parse(toChainPage(chain));
  });

  it('opens the demo chain on the action verdict and a field-level change', () => {
    const chain = byId('pchain:w0107-275641');
    const page = toChainPage(chain);
    expect(page.opening).toBe('changes');
    expect(page.actionVerdict.verdict).toBe('no');
    expect(page.actionVerdict.label.en).toContain('cancelled');
    expect(page.headline).toEqual({
      en: 'Closing date extended by 32 days',
      fr: 'Date de clôture reportée de 32 jours',
    });
    const change = chain.changes.find(item => item.kind === 'closing-date');
    expect(change).toMatchObject({
      field: 'closingAt', deltaDays: 32, significance: 'medium', provenance: 'publisher',
      before: { en: '2026-10-26T16:00:00' },
      after: { en: '2026-11-27T16:00:00' },
      to: { referenceNumber: 'cb-249-17542922', amendmentNumber: '001' },
    });
    expect(change?.citation).toMatchObject({ source: 'canadabuys-tender', recordId: 'cb-249-17542922~001' });
    expect(change?.citation.receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('states the public read, gated habit and canonical citation URL', () => {
    const chain = byId('pchain:w0107-275641');
    const page = toChainPage(chain);
    expect(page.access).toEqual({
      record: 'public', metering: 'none', watch: 'gated', alerts: 'gated',
      organizationWatch: 'gated', briefCreation: 'gated', signInPath: '/sign-in',
    });
    expect(page.canonical.path).toBe('/en/record/' + encodeURIComponent(chain.chainId));
    expect(page.canonical.citationAnchors).toHaveLength(chain.editions.length);
    expect(page.alert.access).toBe('gated');
    expect(page.alert.line.en).toContain(chain.actionVerdict.label.en);
    expect(toAlertLine(chain).chainId).toBe(chain.chainId);
    expect(canonicalPath(chain, 'fr').startsWith('/fr/record/')).toBe(true);
  });

  it('keeps buyer, contracting authority and end user separate', () => {
    const chain = byId('pchain:ws5656592668');
    expect(chain.organizations.some(org => org.role === 'contracting-authority' && org.id === 'org:pspc')).toBe(true);
    expect(chain.organizations.some(org => org.role === 'end-user' && org.id === 'org:dnd')).toBe(true);
    expect(chain.organizations.some(org => org.role === 'buyer' && org.id === 'org:dnd')).toBe(true);
    expect(Object.keys(chain)).not.toContain('issuer');
  });

  it('keeps both role claims when the tender and the award disagree', () => {
    const chain = byId('pchain:30007432');
    const authorities = chain.organizations.filter(org => org.role === 'contracting-authority').map(org => org.id).sort();
    expect(authorities).toEqual(['org:dfo', 'org:dnd']);
  });

  it('deduplicates award rows by contract number without summing sources', () => {
    const chain = byId('pchain:w8486-270966-a');
    expect(chain.awards).toHaveLength(9);
    expect(chain.money?.values).toHaveLength(1);
    expect(chain.money?.values[0]).toMatchObject({ currency: 'CAD', contractCount: 9 });
    expect(chain.money?.values[0].citation.source).toBe('canadabuys-award');
    expect(chain.money?.note.en).toContain('never added');
    expect(chain.money?.note.en).toContain('not converted');
    expect(Object.keys(chain.money ?? {})).not.toContain('total');
  });

  it('keeps currencies in separate values and never converts them', () => {
    const chain = byId('pchain:w8485-269119-a');
    expect(chain.money?.values.map(value => value.currency).sort()).toEqual(['CAD', 'USD']);
    expect(chain.money?.values.every(value => value.citation.source === 'canadabuys-award')).toBe(true);
    expect(chain.money?.values.some(value => value.currency === 'USD' && value.amount === 137230.36)).toBe(true);
  });

  it('does not attach a placeholder procurement id to a reference-only chain', () => {
    const refOnly = {
      ...notice({ ref: 'REF-ONLY-1', sol: '', published: '2026-11-01', closing: '2026-11-20', status: 'Expired' }),
      solicitationNumber: null,
    };
    const input: ChainInput = {
      ...synthetic([refOnly]),
      proactiveContracts: [{
        referenceNumber: 'C-NA-1', procurementId: 'N/A', vendorName: 'Vendor', contractValue: '1',
        originalValue: '1', amendmentValue: '0', contractDate: '2026-01-01', reportingPeriod: '2026-Q1',
        descriptionEn: null, descriptionFr: null, sourceUrl: receipt.sourceUrl,
      }],
    };
    const chain = buildProcurementChains(input, { asOf: AS_OF, resolver })[0]!;
    expect(chain.solicitationNumber).toBeNull();
    expect(chain.chainId).toBe('pref:ref-only-1');
    expect(chain.contractHistory.proactive).toHaveLength(0);
  });

  it('uses one pchain for normalized solicitation variants and deduplicates identical source rows', () => {
    const first = notice({ ref: 'T-ID-1', sol: 'SOL-ID-1', published: '2026-12-01', closing: '2026-12-20' });
    const sameRecord = { ...first };
    const secondEdition = {
      ...notice({ ref: 'T-ID-2', sol: ' sol id 1 ', published: '2026-12-02', closing: '2026-12-21' }),
      amendmentNumber: '002',
    };
    const built = buildSynthetic([first, sameRecord, secondEdition]);
    expect(chainIdFor('SOL-ID-1', 'T-ID-1')).toBe('pchain:sol-id-1');
    expect(built).toHaveLength(1);
    expect(built[0]?.chainId).toBe('pchain:sol-id-1');
    expect(built[0]?.editions).toHaveLength(2);
  });

  it('fails closed instead of creating pchain and pref copies for one source record', () => {
    const referenceOnly = notice({ ref: 'T-ID-COLLISION', sol: '', published: '2026-12-01', closing: '2026-12-20' });
    const withSolicitation = { ...referenceOnly, solicitationNumber: 'SOL-COLLISION' };
    expect(chainIdFor(null, 'T-ID-COLLISION')).toBe('pref:t-id-collision');
    expect(() => buildSynthetic([referenceOnly, withSolicitation]))
      .toThrow(/Unresolved procurement chain identity collision for tender:T-ID-COLLISION~001/);
  });

  it('skips rows without any normalizable chain identity while keeping valid rows', () => {
    const invalid = {
      ...notice({ ref: 'N/A', sol: '', published: '2026-12-01', closing: '2026-12-20' }),
      referenceNumber: 'N/A',
    };
    const valid = notice({ ref: 'T-ID-VALID', sol: 'SOL-ID-VALID', published: '2026-12-02', closing: '2026-12-21' });
    const built = buildSynthetic([invalid, valid]);
    expect(built).toHaveLength(1);
    expect(built[0]?.chainId).toBe('pchain:sol-id-valid');
    expect(built[0]?.editions).toHaveLength(1);
  });

  it('keeps a closing-date change bid-critical on an awarded chain', () => {
    const first = notice({ ref: 'AW-1', sol: 'AWARDED-DIFF', published: '2026-10-01', closing: '2026-10-20', status: 'Expired' });
    const second = {
      ...notice({ ref: 'AW-2', sol: 'AWARDED-DIFF', published: '2026-10-10', closing: '2026-10-25', status: 'Expired' }),
      amendmentNumber: '002',
    };
    const awarded = buildSynthetic([first, second], [
      award({ ref: 'AW-A', sol: 'AWARDED-DIFF', contract: 'C-AW', awarded: '2026-10-30', value: '1000' }),
    ])[0]!;
    expect(awarded.stage).toBe('awarded');
    const page = toChainPage(awarded);
    const view = toProcurementRecordView({
      page, ...toPublicPageComponents(awarded), access: page.access, lang: 'en',
    });
    const closing = view.changes.find(change => change.field === 'closingAt');
    expect(closing?.critical).toBe(true);
  });

  it('keeps proactive disclosure in private validation and out of the public page', () => {
    const chain = byId('pchain:s5463484');
    expect(chain.contractHistory.proactive.length).toBeGreaterThan(0);
    expect(chain.money?.values.every(value => value.citation.source === 'canadabuys-award')).toBe(true);
    const page = toChainPage(chain);
    expect(page.contractHistory.proactive).toHaveLength(0);
    expect(page.chain.contractHistory.proactive).toHaveLength(0);
    expect(JSON.stringify(page)).not.toContain('proactive-disclosure');
    expect(page.contractHistory.note.en).toContain('private validation only');
  });

  it('flags a notice reclassified as an ACAN and a re-tender', () => {
    const acan = byId('pchain:w6369-26-x006');
    expect(acan.changes.some(change => change.kind === 'notice-type'
      && (change.after?.en ?? '').includes('Advance Contract Award'))).toBe(true);
    const retender = byId('pchain:w8486-270882a');
    expect(retender.changes.some(change => change.kind === 're-tender')).toBe(true);
  });

  it('marks an amendment that arrived without a field-level diff', () => {
    const built = buildSynthetic([
      notice({ ref: 'T-1', sol: 'SOL-DIFF', published: '2026-12-01', closing: '2026-12-20' }),
      notice({ ref: 'T-2', sol: 'SOL-DIFF', published: '2026-12-03', closing: '2026-12-20' }),
    ]);
    expect(built[0]?.diffState).toBe('amendment-arrived-diff-unavailable');
    expect(built[0]?.actionVerdict.verdict).toBe('caution');
    expect(built[0]?.actionVerdict.caveats.some(caveat => caveat.en.includes('diff is unavailable'))).toBe(true);

    // Smoke proof of the state the D2 audit could only call live-unproven:
    // the served page and record view say the diff is unavailable, keep the
    // caution verdict, and never invent a before/after value.
    const chain = built[0]!;
    const page = toChainPage(chain);
    expect(page.changePanel.state).toBe('amendment-arrived-diff-unavailable');
    const view = toProcurementRecordView({
      page, ...toPublicPageComponents(chain), access: page.access, lang: 'en',
    });
    expect(view.latest?.diffUnavailable).toBe(true);
    expect(view.latest?.consequence).toBe(view.copy.diffUnavailable);
    expect(view.latest?.before).toBeNull();
    expect(view.latest?.after).toBeNull();
    expect(view.action.verdict).toBe('caution');
    expect(view.action.caveats.some(caveat => /diff|amendment/i.test(caveat))).toBe(true);
    const french = toProcurementRecordView({
      page, ...toPublicPageComponents(chain), access: page.access, lang: 'fr',
    });
    expect(french.latest?.consequence).toBe(french.copy.diffUnavailable);
  });

  it('marks a real field diff as available', () => {
    const chain = byId('pchain:s5767070');
    expect(chain.diffState).toBe('available');
    expect(chain.editionOrderAnomaly).toBe(true);
  });

  it('orders the timeline newest first and keeps the original notice last', () => {
    const chain = byId('pchain:w0107-275641');
    expect(chain.editions.map(edition => edition.referenceNumber)).toEqual(['cb-249-17542922', 'cb-326-90386313']);
    expect(chain.editions.at(-1)?.referenceNumber).toBe('cb-326-90386313');
    expect(toChainPage(chain).timeline[0]?.referenceNumber).toBe('cb-249-17542922');
  });

  it('labels a not-observed record without calling it removed and without changing the verdict', () => {
    const base = byId('pchain:w0107-275641');
    const observed = buildProcurementChains({
      ...fixture,
      observations: { [base.chainId]: { state: 'not-observed-in-import' } },
    }, { asOf: AS_OF, resolver }).find(chain => chain.chainId === base.chainId)!;
    expect(observed.observationState).toBe('not-observed-in-import');
    expect(observed.observationNote?.en).toContain('not observed');
    expect(observed.actionVerdict.caveats.some(caveat => caveat.en.includes('not observed'))).toBe(true);
    expect(observed.actionVerdict.label).toEqual(base.actionVerdict.label);
  });

  it('labels our correction as ours, keeps it out of the latest change and does not change the action', () => {
    const base = byId('pchain:w0107-275641');
    const correction: ProcurementChange = {
      ...base.changes[0]!,
      changeId: 'correction:test:1',
      provenance: 'our-record',
      changedAt: '2026-12-04',
      summary: { en: 'We corrected our record.', fr: 'Nous avons corrigé notre fiche.' },
    };
    const corrected = buildProcurementChains({
      ...fixture,
      corrections: [{ chainId: base.chainId, change: correction }],
    }, { asOf: AS_OF, resolver }).find(chain => chain.chainId === base.chainId)!;
    expect(corrected.changes.some(change => change.provenance === 'our-record')).toBe(true);
    expect(corrected.latestChange?.provenance).not.toBe('our-record');
    expect(corrected.diffState).toBe(base.diffState);
    expect(corrected.actionVerdict.label).toEqual(base.actionVerdict.label);
  });

  it('produces yes only when a current deadline supports action', () => {
    const open = buildSynthetic([notice({ ref: 'T-1', sol: 'SOL-OPEN', published: '2026-12-01', closing: '2026-12-10' })])[0]!;
    expect(open.actionVerdict).toMatchObject({ verdict: 'yes', action: 'bid', deadlineKind: 'closing', daysLeft: 6 });
    expect(open.actionVerdict.deadline).toBe('2026-12-10T14:00:00');

    const acan = buildSynthetic([
      notice({ ref: 'A-1', sol: 'SOL-ACAN', published: '2026-12-01', closing: '2026-12-20', type: 'Advance Contract Award Notice' }),
    ])[0]!;
    expect(acan.actionVerdict).toMatchObject({ verdict: 'yes', action: 'challenge', deadlineKind: 'acan-challenge' });
    expect(acan.actionVerdict.deadline).toBe('2026-12-08');
  });

  it('returns zero false yes on six adversarial chains', () => {
    const adversarial = [
      buildSynthetic([notice({ ref: 'T-1', sol: 'A-PAST', published: '2026-11-01', closing: '2026-12-03', status: 'Open' })])[0],
      buildSynthetic([notice({ ref: 'T-2', sol: 'A-CANCEL', published: '2026-11-01', closing: '2026-12-20', status: 'Cancelled' })])[0],
      buildSynthetic([
        notice({ ref: 'T-3', sol: 'A-AWARD', published: '2026-11-01', closing: '2026-11-20', status: 'Expired' }),
      ], [award({ ref: 'A-3', sol: 'A-AWARD', contract: 'C-3', awarded: '2026-12-02', value: '1000' })])[0],
      buildSynthetic([
        notice({ ref: 'A-4', sol: 'A-ACAN', published: '2026-11-20', closing: '2026-12-20', type: 'Advance Contract Award Notice' }),
      ])[0],
      buildSynthetic([notice({ ref: 'T-5', sol: 'A-WITHDRAWN', published: '2026-11-01', closing: '2026-12-20', status: 'Cancelled' })])[0],
      buildSynthetic([notice({ ref: 'T-6', sol: 'A-NODATE', published: '2026-11-01', closing: '2026-11-15', status: 'Open' })])[0],
    ];
    expect(adversarial.every(chain => chain !== undefined)).toBe(true);
    expect(adversarial.map(chain => chain!.actionVerdict.verdict)).toEqual(['no', 'no', 'no', 'no', 'no', 'no']);
  });

  it('flags an award date after the snapshot and does not use it as an action date', () => {
    const future = buildSynthetic([], [{
      ...award({ ref: 'A-FUTURE', sol: 'SOL-FUTURE', contract: 'C-FUTURE', awarded: '2029-08-31', value: '1000' }),
      publishedAt: '2026-08-31',
    }])[0]!;
    expect(future.awards[0]?.dateAnomaly).toBe(true);
    expect(future.actionVerdict.verdict).toBe('no');
    expect(future.actionVerdict.label.en).toContain('31 Aug 2026');
    expect(future.actionVerdict.caveats.some(caveat => caveat.en.includes('after the snapshot date'))).toBe(true);
  });

  it('keeps an affirmative verdict and adds a caveat for a contracting-authority conflict', () => {
    const conflict = buildSynthetic([
      notice({ ref: 'T-1', sol: 'SOL-CONFLICT', published: '2026-12-01', closing: '2026-12-20', authority: 'Department of Fisheries and Oceans (DFO)' }),
    ], [
      award({ ref: 'A-1', sol: 'SOL-CONFLICT', contract: 'C-1', awarded: '2026-12-02', value: '1000', authority: 'Department of National Defence (DND)' }),
    ])[0]!;
    expect(conflict.actionVerdict.verdict).toBe('yes');
    expect(conflict.actionVerdict.caveats.some(caveat => caveat.en.includes('contracting authority is disputed'))).toBe(true);
  });

  it('states stale coverage and the snapshot age instead of claiming live freshness', () => {
    for (const chain of chains) {
      expect(chain.coverage.state).toBe('stale');
      expect(chain.coverage.ageHours).toBeGreaterThan(48);
      expect(chain.coverage.notes[0].en).toContain('2026-11-29T08:29:06');
      expect(chain.coverage.notes[2].en).toContain('does not state a time zone');
      expect(chain.coverage.notes[0].en).not.toMatch(/2\s*h(our)?/i);
    }
  });

  it('marks the receipt set materialization-wide and carries each chain’s own used subset', () => {
    for (const chain of chains) {
      const used = chain.coverage.usedSources ?? [];
      expect(used.length).toBeGreaterThan(0);
      const materialization = new Set(chain.coverage.sources.map(source => source.sourceUrl));
      for (const source of used) expect(materialization.has(source.sourceUrl)).toBe(true);
      expect(chain.coverage.sourcesProvenance).toEqual({ scope: 'materialization', label: materializationSourcesLabel });
    }
  });

  it('parses coverage stored before used sources existed and falls back to the materialization set', () => {
    const stored = JSON.parse(JSON.stringify(byId('pchain:w0107-275641').coverage)) as Record<string, unknown>;
    delete stored.usedSources;
    delete stored.sourcesProvenance;
    const legacy = chainCoverageSchema.parse(stored);
    expect(legacy.usedSources).toBeUndefined();
    expect(legacy.sourcesProvenance).toBeUndefined();
    const current = publicCoverageFor(legacy, '2026-12-04T23:59:59Z');
    // The fallback is the old list, and the public boundary now labels it.
    expect(current.usedSources).toEqual(current.sources);
    expect(current.sourcesProvenance).toEqual({ scope: 'materialization', label: materializationSourcesLabel });
    expect(coverageDataThrough(current)).toBe(coverageDataThrough(legacy));
  });

  it('builds coverage with the shared 24h stale threshold, fresh at exactly 24h', () => {
    const input = {
      ...synthetic([notice({
        ref: 'T-STALE', sol: 'SOL-STALE', published: '2026-12-01', closing: '2026-12-20',
        endUser: ['Department of National Defence (DND)'],
      })]),
      observedAt: '2026-12-04T00:00:00Z',
    };
    const at23h59 = buildProcurementChains(input, { asOf: '2026-12-04T23:59:00Z', resolver })[0]!;
    expect(at23h59.coverage.staleAfterHours).toBe(PROCUREMENT_STALE_AFTER_HOURS);
    expect(at23h59.coverage.state).toBe('current');
    const at24 = buildProcurementChains(input, { asOf: '2026-12-05T00:00:00Z', resolver })[0]!;
    expect(at24.coverage.state).toBe('current');
    const at24h01 = buildProcurementChains(input, { asOf: '2026-12-05T00:01:00Z', resolver })[0]!;
    expect(at24h01.coverage.state).toBe('stale');
  });

  it('refuses a divergent stale threshold override in the coverage builder', () => {
    const input = synthetic([notice({ ref: 'T-STALE-2', sol: 'SOL-STALE-2', published: '2026-12-01', closing: '2026-12-20' })]);
    expect(() => buildProcurementChains(input, { asOf: AS_OF, resolver, staleAfterHours: 48 }))
      .toThrow(/shared PROCUREMENT_STALE_AFTER_HOURS/);
    expect(() => buildProcurementChains(input, { asOf: AS_OF, resolver, staleAfterHours: PROCUREMENT_STALE_AFTER_HOURS }))
      .not.toThrow();
  });

  it('supports an award-only chain with no tender edition', () => {
    const awardOnly = buildSynthetic([], [award({ ref: 'A-1', sol: 'SOL-AWARD', contract: 'C-1', awarded: '2026-12-02', value: '1000' })]);
    expect(awardOnly).toHaveLength(1);
    expect(awardOnly[0]?.editions).toHaveLength(0);
    expect(awardOnly[0]?.stage).toBe('awarded');
    expect(awardOnly[0]?.actionVerdict.verdict).toBe('no');
    expect(chainPageSchema.parse(toChainPage(awardOnly[0]!)).timeline).toHaveLength(0);
  });

  it('filters the DND list without collapsing the role that matched', () => {
    const list = selectChains(chains, { organizationId: 'org:dnd', limit: 100 });
    expect(list.total).toBeGreaterThan(0);
    expect(list.items.find(item => item.chainId === 'pchain:ws5656592668')?.matchedRoles).toEqual(['end-user']);
    expect(list.items.find(item => item.chainId === 'pchain:w0107-275641')?.matchedRoles).toContain('contracting-authority');
  });

  it('filters actionable and changed-since rows and paginates', () => {
    const actionable = selectChains(chains, { actionable: true, limit: 100 });
    expect(actionable.items.every(item => item.actionVerdict.verdict === 'yes' || item.actionVerdict.verdict === 'caution')).toBe(true);
    const changed = selectChains(chains, { changedSince: '2026-11-01', limit: 100 });
    expect(changed.items.every(item => (item.latestChange?.changedAt ?? '') >= '2026-11-01')).toBe(true);
    const first = selectChains(chains, { limit: 2, offset: 0 });
    expect(first.items).toHaveLength(2);
    expect(first.nextOffset).toBe(2);
  });

  it('uses one chain identity in the pursuit watch, the organization watch and the page', () => {
    const chain = byId('pchain:w0107-275641');
    const page = toChainPage(chain);
    const watch = toOrganizationWatch(chains, { organizationId: 'org:dnd', since: '2026-01-01', limit: 100 });
    const event = watch.events.find(item => item.chainId === chain.chainId);
    expect(event).toBeDefined();
    expect(event?.chainId).toBe(page.chain.chainId);
    expect(event?.citation).toEqual(chain.latestChange?.citation);
    expect(event?.url).toBe(page.canonical.path);
    expect(watch.access).toBe('gated');
  });

  it('surfaces ACAN records in the organization watch and planned records when an RFI is open', () => {
    const watch = toOrganizationWatch(chains, { organizationId: 'org:dnd', since: '2026-01-01', limit: 5000 });
    expect(watch.events.some(event => event.event === 'acan')).toBe(true);
    expect(watch.counts.acan).toBeGreaterThan(0);

    const planned = buildSynthetic([
      notice({ ref: 'RFI-1', sol: 'SOL-PLANNED', published: '2026-12-01', closing: '2026-12-20', type: 'Request for Information' }),
    ])[0]!;
    const plannedWatch = toOrganizationWatch([planned], { organizationId: 'org:dnd', since: '2026-12-01', limit: 10 });
    expect(plannedWatch.events[0]?.event).toBe('planned');
  });

  it('makes the watch view the default home with a since-last-visit ledger and a Reviewed baseline', () => {
    const view = buildWatchView(chains, { scope: 'pursuit', since: '2026-01-01', limit: 100 });
    expect(view.defaultHome).toBe(true);
    expect(view.access).toBe('gated');
    expect(view.unreadCount).toBeGreaterThan(0);
    const latest = view.items.map(item => item.changedAt).sort().at(-1);
    expect(latest).toBeDefined();
    const reviewed = buildWatchView(chains, { scope: 'pursuit', since: '2026-01-01', reviewedAt: latest, limit: 100 });
    expect(reviewed.unreadCount).toBe(0);
    expect(reviewed.items.every(item => !item.unread)).toBe(true);
  });

  it('sorts pursuit watch by what needs action today and defaults organization watch to this week', () => {
    const open = buildSynthetic([notice({ ref: 'P-1', sol: 'WATCH-OPEN', published: '2026-12-01', closing: '2026-12-10' })])[0]!;
    const closed = buildSynthetic([notice({ ref: 'P-2', sol: 'WATCH-CLOSED', published: '2026-11-01', closing: '2026-11-20', status: 'Expired' })])[0]!;
    const pursuit = buildWatchView([closed, open], { scope: 'pursuit', since: '2026-01-01', limit: 10 });
    expect(pursuit.items[0]?.chainId).toBe(open.chainId);
    expect(pursuit.items[0]?.action.verdict).toBe('yes');
    const organization = buildWatchView(chains, {
      scope: 'organization', organizationId: 'org:dnd', now: '2026-12-04T23:59:59Z', limit: 10,
    });
    expect(organization.scope).toBe('organization');
    expect(organization.since).toBe('2026-11-27');
    expect(organization.items.every(item => item.url.startsWith('/en/record/'))).toBe(true);
  });

  it('shows a closed watch row as no action without an act-by date', () => {
    const closed = buildSynthetic([
      notice({ ref: 'P-3', sol: 'WATCH-CLOSED-ROW', published: '2026-11-01', closing: '2026-11-20', status: 'Expired' }),
    ])[0]!;
    const view = buildWatchView([closed], { scope: 'pursuit', since: '2026-01-01', limit: 10 });
    expect(view.items).toHaveLength(1);
    expect(view.items[0]?.action.verdict).toBe('no');
    const display = watchActionDisplay(view.items[0]!.action, 'en', 'No action');
    expect(display.label).toBe('No action — closed 20 Nov 2026.');
    expect(display.deadline).toBeNull();
    expect(display.daysLeft).toBeNull();
  });

  it('builds a dated cited brief of three chains at a public URL', () => {
    const selected = chains.slice(0, 3);
    const brief = buildCitedBrief(chains, {
      briefId: 'dnd-week-of-1-dec',
      title: 'DND procurement changes, week of 1 December',
      chainIds: selected.map(chain => chain.chainId),
      preparedBy: { seat: 'bd-gr', name: 'Test GR lead' },
    }, AS_OF);
    citedBriefSchema.parse(brief);
    expect(brief.access).toBe('public');
    expect(brief.url).toBe('/en/brief/dnd-week-of-1-dec');
    expect(brief.chains).toHaveLength(3);
    expect(brief.chains.every(item => item.citations.length > 0)).toBe(true);
    expect(brief.chains[0]?.citations[0]).toEqual(selected[0]?.editions[0]?.citation);
    expect(JSON.stringify(brief)).not.toContain('proactive-disclosure');
  });

  it('dates a brief by the observed data, not by the preparation clock', () => {
    const selected = chains.slice(0, 3);
    const brief = buildCitedBrief(chains, {
      briefId: 'dnd-week-of-1-dec', title: 'DND procurement changes, week of 1 December',
      chainIds: selected.map(chain => chain.chainId), preparedBy: { seat: 'bd-gr', name: 'Test GR lead' },
    }, AS_OF);
    const observed = selected.map(chain => chain.coverage.sources.map(source => source.observedAt).sort().at(-1) ?? '');
    expect(brief.asOf).toBe([...observed].sort()[0]);
    expect(brief.asOf).not.toBe(AS_OF);
    expect(Date.parse(brief.asOf)).toBeLessThan(Date.parse(AS_OF));
    expect(brief.chains.every(chain => chain.coverage.state === 'stale')).toBe(true);
  });

  it('refuses a brief with fewer than three or more than ten chains', () => {
    expect(() => buildCitedBrief(chains, {
      briefId: 'too-small', title: 'Too small', chainIds: chains.slice(0, 2).map(chain => chain.chainId),
      preparedBy: { seat: 'capture', name: 'Test' },
    }, AS_OF)).toThrow();
    expect(() => buildCitedBrief(chains, {
      briefId: 'too-large', title: 'Too large', chainIds: [...chains, ...chains].slice(0, 11).map(chain => chain.chainId),
      preparedBy: { seat: 'capture', name: 'Test' },
    }, AS_OF)).toThrow();
  });

  it('contains no reason block and no spend total in the public page', () => {
    const page = toChainPage(byId('pchain:w0107-275641'));
    const serialized = JSON.stringify(page);
    expect(Object.keys(page)).not.toContain('context');
    expect(Object.keys(page)).not.toContain('why');
    expect(serialized).not.toContain('acan-justification');
    expect(serialized).not.toContain('planned-procurement');
    expect(serialized).not.toContain('funding-identifier');
    expect(serialized).not.toContain('spendTotal');
    expect(serialized).not.toContain('portfolioTotal');
  });

  it('gives every displayed number a citation and a receipt', () => {
    for (const chain of chains) {
      for (const edition of chain.editions) expect(edition.citation.receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
      for (const award of chain.awards) expect(award.citation.receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
      for (const value of chain.money?.values ?? []) expect(value.citation.receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
      for (const change of chain.changes) expect(change.citation.receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(chain.actionVerdict.citation.receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
  });
});
