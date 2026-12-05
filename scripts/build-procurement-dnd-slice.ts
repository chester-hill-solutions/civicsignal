/* eslint-disable @typescript-eslint/no-non-null-assertion -- test fixtures and the local slice use known-shape records. */
import { readFile, writeFile } from 'node:fs/promises';
import { normalizeForSearch } from '../src/text';
import { emitPublicProcurementItem } from '../src/procurement/licensing';
import { emitPublicChainPage } from '../src/procurement/public';
import { procurementDecision } from '../src/procurement/access';
import { toAwardHistory, toCoverageView, toWhoBlock } from '../src/procurement/view';
import {
  buildCitedBrief, buildProcurementChains, buildWatchView, canonicalPath, chainPageSchema, moneySummarySchema,
  procurementChainSchema, toAlertLine, toChainPage, toOrganizationWatch,
  type ChainInput, type OrganizationIdentity, type OrganizationResolver, type SourceReceipt,
} from '../src/procurement/chain';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type FixtureInput = ChainInput & { label: string; organizations: Crosswalk };

const FIXTURE = new URL('../test/fixtures/procurement/dnd-chain-input.json', import.meta.url);
const FULL = new URL('../tmp/procurement/dnd-full-input.json', import.meta.url);
const EVIDENCE = new URL('../docs/evidence/2026-12-04/procurement-dnd-chain-slice.json', import.meta.url);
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

function count<T extends string>(values: T[]) {
  const result: Record<string, number> = {};
  for (const value of values) result[value] = (result[value] ?? 0) + 1;
  return result;
}

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8')) as FixtureInput;
const full = JSON.parse(await readFile(FULL, 'utf8')) as FixtureInput;
const resolver = resolverFrom(fixture.organizations);
const fixtureChains = buildProcurementChains(fixture, { asOf: AS_OF, resolver });
const fullChains = buildProcurementChains(full, { asOf: AS_OF, resolver });
for (const chain of fullChains) procurementChainSchema.parse(chain);
const pages = fullChains.map(toChainPage);
for (const page of pages) chainPageSchema.parse(page);

function find(chainId: string) {
  const chain = fullChains.find(item => item.chainId === chainId);
  if (!chain) throw new Error('Missing chain ' + chainId);
  return chain;
}

const demo = find('pchain:w0107-275641');
const cancellation = find('pchain:w6570-25007');
const pspcForDnd = find('pchain:ws5656592668');
const roleConflict = find('pchain:30007432');
const nineAwards = find('pchain:w8486-270966-a');
const usd = find('pchain:w8485-269119-a');
const anomaly = find('pchain:s5767070');

const receipt: SourceReceipt = {
  collection: 'fixture', sourceUrl: 'https://example.invalid/fixture.csv',
  sha256: 'a'.repeat(64), bytes: 1, observedAt: '2026-12-04T00:00:00Z', cadence: 'unknown',
};

function syntheticNotice(options: {
  ref: string; sol: string; published: string; closing: string; status?: string;
  type?: string; authority?: string;
}) {
  return {
    referenceNumber: options.ref,
    amendmentNumber: '001',
    solicitationNumber: options.sol,
    titleEn: 'Synthetic verification notice',
    titleFr: 'Avis de vérification synthétique',
    publishedAt: options.published,
    closingAt: options.closing,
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
    endUserNamesEn: [],
    endUserNamesFr: [],
  };
}

function syntheticAward(options: { ref: string; sol: string; contract: string; awarded: string; value: string; authority?: string }) {
  return {
    referenceNumber: options.ref,
    amendmentNumber: '001',
    solicitationNumber: options.sol,
    titleEn: 'Synthetic verification notice',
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

function synthetic(tenders: ReturnType<typeof syntheticNotice>[], awards: ReturnType<typeof syntheticAward>[] = []) {
  return buildProcurementChains({
    observedAt: AS_OF, receipts: [receipt], tenderNotices: tenders, awardNotices: awards,
    proactiveContracts: [], contractHistoryState: 'outside-inventory',
  }, { asOf: AS_OF, resolver });
}

const open = synthetic([syntheticNotice({ ref: 'S-1', sol: 'SYNTH-OPEN', published: '2026-12-01', closing: '2026-12-10T14:00:00' })])[0]!;
const acan = synthetic([syntheticNotice({ ref: 'S-2', sol: 'SYNTH-ACAN', published: '2026-12-01', closing: '2026-12-20T14:00:00', type: 'Advance Contract Award Notice' })])[0]!;
const diffUnavailable = synthetic([
  syntheticNotice({ ref: 'S-3', sol: 'SYNTH-DIFF', published: '2026-12-01', closing: '2026-12-20T14:00:00' }),
  syntheticNotice({ ref: 'S-4', sol: 'SYNTH-DIFF', published: '2026-12-03', closing: '2026-12-20T14:00:00' }),
])[0]!;
const conflict = synthetic([
  syntheticNotice({ ref: 'S-5', sol: 'SYNTH-CONFLICT', published: '2026-12-01', closing: '2026-12-20T14:00:00', authority: 'Department of Fisheries and Oceans (DFO)' }),
], [syntheticAward({ ref: 'S-6', sol: 'SYNTH-CONFLICT', contract: 'C-1', awarded: '2026-12-02', value: '1000', authority: 'Department of National Defence (DND)' })])[0]!;

const adversarial = [
  synthetic([syntheticNotice({ ref: 'A-1', sol: 'ADV-PAST', published: '2026-11-01', closing: '2026-12-03T14:00:00', status: 'Open' })])[0]!,
  synthetic([syntheticNotice({ ref: 'A-2', sol: 'ADV-CANCEL', published: '2026-11-01', closing: '2026-12-20T14:00:00', status: 'Cancelled' })])[0]!,
  synthetic([syntheticNotice({ ref: 'A-3', sol: 'ADV-AWARD', published: '2026-11-01', closing: '2026-11-20T14:00:00', status: 'Expired' })],
    [syntheticAward({ ref: 'A-4', sol: 'ADV-AWARD', contract: 'C-2', awarded: '2026-12-02', value: '1000' })])[0]!,
  synthetic([syntheticNotice({ ref: 'A-5', sol: 'ADV-ACAN', published: '2026-11-20', closing: '2026-12-20T14:00:00', type: 'Advance Contract Award Notice' })])[0]!,
  synthetic([syntheticNotice({ ref: 'A-6', sol: 'ADV-NODATE', published: '2026-11-01', closing: '2026-11-15T14:00:00', status: 'Open' })])[0]!,
  synthetic([], [syntheticAward({ ref: 'A-7', sol: 'ADV-AWARDONLY', contract: 'C-3', awarded: '2026-12-02', value: '1000' })])[0]!,
];

const organizationWatch = toOrganizationWatch(fullChains, { organizationId: 'org:dnd', since: '2026-11-01', limit: 200 });
const organizationWatchYear = toOrganizationWatch(fullChains, { organizationId: 'org:dnd', since: '2026-01-01', limit: 5000 });
const brief = buildCitedBrief(fullChains, {
  briefId: 'dnd-changes-1-dec-2026',
  title: 'DND procurement changes, week of 1 December 2026',
  chainIds: [demo.chainId, cancellation.chainId, pspcForDnd.chainId],
  preparedBy: { seat: 'bd-gr', name: 'Local verification fixture' },
  asOf: AS_OF,
}, AS_OF);
const demoPage = toChainPage(demo);
const demoEvent = organizationWatch.events.find(event => event.chainId === demo.chainId);
const serializedPage = JSON.stringify(demoPage);
const watchView = buildWatchView(fullChains, { scope: 'pursuit', since: '2026-11-01', limit: 100 });
const watchReviewedAt = watchView.items.map(item => item.changedAt).sort().at(-1);
const reviewedView = buildWatchView(fullChains, { scope: 'pursuit', since: '2026-11-01', reviewedAt: watchReviewedAt, limit: 100 });
const organizationView = buildWatchView(fullChains, { scope: 'organization', organizationId: 'org:dnd', now: AS_OF, limit: 100 });
const proactiveChain = find('pchain:s5463484');
const proactivePage = toChainPage(proactiveChain);

const checks = {
  demoHasFieldDiff: demo.changes.some(change => change.kind === 'closing-date' && change.deltaDays === 32),
  demoOpensOnChange: demoPage.opening === 'changes',
  demoHasActionVerdict: demoPage.actionVerdict.verdict === 'no' && demoPage.actionVerdict.label.en.includes('cancelled'),
  cancellationIsAFieldDiff: cancellation.changes.some(change => change.kind === 'cancellation'
    && change.before?.en === 'Expired' && change.after?.en === 'Cancelled'),
  publicReadOnly: demoPage.access.record === 'public' && demoPage.access.metering === 'none',
  watchAndBriefGated: demoPage.access.watch === 'gated' && demoPage.access.alerts === 'gated'
    && demoPage.access.organizationWatch === 'gated' && demoPage.access.briefCreation === 'gated',
  canonicalPath: demoPage.canonical.path === canonicalPath(demo, 'en'),
  alertCarriesActionAndDate: demoPage.alert.line.en.includes(demoPage.actionVerdict.label.en),
  watchViewDefaultHome: watchView.defaultHome && watchView.access === 'gated' && watchView.unreadCount > 0,
  reviewedResetsBaseline: reviewedView.unreadCount === 0 && reviewedView.items.every(item => !item.unread),
  organizationWatchThisWeek: organizationView.since === '2026-11-27',
  noReasonBlock: !serializedPage.includes('acan-justification')
    && !serializedPage.includes('planned-procurement') && !serializedPage.includes('"context"'),
  publicPageOmitsFin16: !serializedPage.includes('proactive-disclosure') && proactivePage.contractHistory.proactive.length === 0,
  privateValidationKeepsFin16: proactiveChain.contractHistory.proactive.length > 0,
  noSpendTotal: !serializedPage.includes('spendTotal') && !serializedPage.includes('portfolioTotal')
    && (demo.money == null || moneySummarySchema.parse(demo.money).values.every(value => value.citation.source === 'canadabuys-award')),
  rolesAreSeparateOnPspcChain: pspcForDnd.organizations.some(org => org.role === 'contracting-authority' && org.id === 'org:pspc')
    && pspcForDnd.organizations.some(org => org.role === 'end-user' && org.id === 'org:dnd'),
  roleConflictKeepsBothClaims: roleConflict.organizations.some(org => org.role === 'contracting-authority' && org.id === 'org:dfo')
    && roleConflict.organizations.some(org => org.role === 'contracting-authority' && org.id === 'org:dnd'),
  nineAwardContractsDedupe: (nineAwards.money?.values[0]?.contractCount ?? 0) === 9 && nineAwards.awards.length === 9,
  currenciesStaySeparate: (usd.money?.values.some(value => value.currency === 'USD') ?? false)
    && (usd.money?.values.some(value => value.currency === 'CAD') ?? false)
    && (usd.money?.values.every(value => value.citation.source === 'canadabuys-award') ?? false),
  amendmentOrderAnomaly: anomaly.editionOrderAnomaly === true,
  openSyntheticIsYes: open.actionVerdict.verdict === 'yes' && open.actionVerdict.action === 'bid',
  acanSyntheticIsChallenge: acan.actionVerdict.verdict === 'yes' && acan.actionVerdict.action === 'challenge',
  diffUnavailableIsCaution: diffUnavailable.diffState === 'amendment-arrived-diff-unavailable'
    && diffUnavailable.actionVerdict.verdict === 'caution',
  roleConflictIsYesWithCaveat: conflict.actionVerdict.verdict === 'yes'
    && conflict.actionVerdict.caveats.some(caveat => caveat.en.includes('contracting authority is disputed')),
  sixAdversarialZeroFalseYes: adversarial.every(chain => chain.actionVerdict.verdict !== 'yes'),
  terminalStagesAreNeverYes: fullChains.filter(chain => ['cancelled', 'closed', 'awarded'].includes(chain.stage))
    .every(chain => chain.actionVerdict.verdict !== 'yes'),
  organizationWatchSameChain: demoEvent != null && demoEvent.chainId === demoPage.chain.chainId
    && demoEvent.url === demoPage.canonical.path,
  organizationWatchHasAcan: (organizationWatchYear.counts.acan ?? 0) > 0,
  briefIsPublicAndCited: brief.access === 'public' && brief.chains.length === 3
    && brief.url === '/en/brief/dnd-changes-1-dec-2026'
    && brief.chains.every(item => item.citations.length > 0),
  staleIsStated: fullChains.every(chain => chain.coverage.state === 'stale' && chain.coverage.ageHours > 48),
  everyChangeHasCitationAndProvenance: fullChains.every(chain => chain.changes.every(change =>
    Boolean(change.citation.receipt.sha256) && ['buyer', 'publisher', 'our-record'].includes(change.provenance))),
  publicLicenceBlocksFin16: (() => {
    try {
      emitPublicProcurementItem({
        sourceId: 'fin-16', recordId: 'slice-check', title: 'Slice check',
        citationUrl: 'https://open.canada.ca/data/dataset/d8f85d91-7dec-4fd1-8055-483b77225d8b',
        retrievalDate: '2026-11-29',
      });
      return false;
    } catch {
      return true;
    }
  })(),
  whoBlockThreeRoles: toWhoBlock(pspcForDnd).roles.length === 3 && toWhoBlock(roleConflict).conflictCount === 1,
  awardHistoryOmitsFin16: toAwardHistory(nineAwards).fin16Public === false
    && toAwardHistory(nineAwards).proactiveOmitted === true,
  coverageViewStale: toCoverageView(demo).state === 'stale'
    && toCoverageView(demo).closingTimeZone === 'not-stated',
  publicBoundaryBlocksFin16: (() => {
    const chain = find('pchain:s5463484');
    const proactive = chain.contractHistory.proactive[0];
    if (!proactive) return false;
    try {
      emitPublicChainPage({ ...toChainPage(chain), citations: [...toChainPage(chain).citations, proactive.citation] });
      return false;
    } catch {
      return true;
    }
  })(),
  publicRecordFree: procurementDecision('record', { authenticated: false }).allowed,
  watchGated: procurementDecision('watch', { authenticated: false }).allowed === false,
};

const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name);
if (failed.length) {
  console.error('FAILED', failed);
  process.exit(1);
}

const summary = {
  schemaVersion: 2,
  scope: 'DND chain read model, public page contract, organization watch and cited brief. Built from the retained 2026-11-29 replay. Not a live acquisition and not a serving deployment.',
  asOf: AS_OF,
  fixture: {
    path: 'test/fixtures/procurement/dnd-chain-input.json',
    label: fixture.label,
    chains: fixtureChains.length,
    tenderRows: fixture.tenderNotices.length,
    awardRows: fixture.awardNotices.length,
    proactiveRows: fixture.proactiveContracts.length,
  },
  population: {
    chains: fullChains.length,
    tenderRows: full.tenderNotices.length,
    awardRows: full.awardNotices.length,
    proactiveRows: full.proactiveContracts.length,
    stages: count(fullChains.map(chain => chain.stage)),
    verdicts: count(fullChains.map(chain => chain.actionVerdict.verdict)),
    actions: count(fullChains.map(chain => chain.actionVerdict.action)),
    diffStates: count(fullChains.map(chain => chain.diffState)),
    changesByKind: count(fullChains.flatMap(chain => chain.changes.map(change => change.kind))),
    chainsWithChange: fullChains.filter(chain => chain.changes.some(change => change.kind !== 'published')).length,
    chainsWithHighChange: fullChains.filter(chain => chain.changes.some(change => change.significance === 'high')).length,
    chainsClosingSoon: fullChains.filter(chain => chain.stage === 'closing-soon').length,
    chainsWithAwardValue: fullChains.filter(chain => chain.money?.values.length).length,
    chainsWithProactive: fullChains.filter(chain => chain.contractHistory.proactive.length).length,
    coverageStale: fullChains.filter(chain => chain.coverage.state === 'stale').length,
    organizationWatchEvents: organizationWatchYear.counts,
  },
  checks,
  examples: {
    changeFirst: {
      chainId: demo.chainId,
      headline: demoPage.headline,
      actionVerdict: demoPage.actionVerdict,
      changes: demo.changes.filter(change => change.kind !== 'published'),
      organizations: demo.organizations,
      coverage: demoPage.coverage,
      canonical: demoPage.canonical,
      alert: demoPage.alert,
    },
    cancellation: {
      chainId: cancellation.chainId,
      actionVerdict: cancellation.actionVerdict,
      changes: cancellation.changes.filter(change => change.kind !== 'published'),
    },
    roleSplit: { chainId: pspcForDnd.chainId, organizations: pspcForDnd.organizations },
    roleConflict: {
      chainId: roleConflict.chainId,
      organizations: roleConflict.organizations,
      note: 'The tender names DFO; the award names DND. The read model keeps both role claims and does not collapse them.',
    },
    nineAwards: { chainId: nineAwards.chainId, awards: nineAwards.awards.length, money: nineAwards.money },
    currencies: { chainId: usd.chainId, money: usd.money },
    diffUnavailable: { chainId: diffUnavailable.chainId, diffState: diffUnavailable.diffState, actionVerdict: diffUnavailable.actionVerdict },
    organizationWatch: {
      access: organizationWatch.access,
      scope: organizationWatch.scope,
      counts: organizationWatchYear.counts,
      sample: organizationWatch.events.slice(0, 5),
    },
    brief: {
      access: brief.access,
      url: brief.url,
      preparedAt: brief.preparedAt,
      chains: brief.chains.map(item => ({ chainId: item.chainId, title: item.title.en, action: item.action.label.en, citations: item.citations.length })),
    },
  },
  citations: {
    note: 'Every change, edition, award and action verdict carries the source URL, record id and acquisition receipt hash.',
    sample: [
      demo.changes.find(change => change.kind === 'closing-date')?.citation,
      cancellation.changes.find(change => change.kind === 'cancellation')?.citation,
      demoPage.actionVerdict.citation,
    ].filter(Boolean),
  },
  limits: [
    'The archive is 2026-11-29. The chain page reports stale coverage; it does not claim the competitor’s two-hour freshness.',
    'End-user organization is present only on the current-fiscal annual tender CSV (399 of 4,877 DND tender rows).',
    'The consolidated contract-history export contains no DND contract for these award notices. Proactive disclosure is a partial separate view (925 rows across the DND population).',
    'The provisional crosswalk in the fixture is not a production identity source. Production must use the shared GEDS organization id.',
    'No spend total is produced. Money is per chain, per source, and per currency.',
    'The ACAN challenge deadline is derived as seven calendar days after publication. The notice does not publish a separate challenge date in the export.',
    'Recompete windows are not produced in M1 because contract end dates are not retained in the chain input.',
  ],
};

await writeFile(EVIDENCE, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify({
  fixture: summary.fixture,
  population: summary.population,
  checks,
  headline: summary.examples.changeFirst.headline,
  actionVerdict: summary.examples.changeFirst.actionVerdict,
  demoChanges: summary.examples.changeFirst.changes.map(change => ({ kind: change.kind, summary: change.summary.en, deltaDays: change.deltaDays })),
  organizationWatch: summary.examples.organizationWatch,
  brief: summary.examples.brief,
}, null, 2));