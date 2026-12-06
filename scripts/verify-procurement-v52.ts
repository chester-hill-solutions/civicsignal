/**
 * V5.2 — six adversarial chains, named, with verdicts and evidence.
 *
 * Five cases come from the retained CanadaBuys 2026-11-29 edition (the V5.1
 * input). The missing-deadline case has no DND row in the retained sample, so it
 * is a clearly labelled synthetic fixture. One control proves the verdict is not
 * trivially "no": an open notice with a future closing returns "yes".
 */
import { readFile, writeFile } from 'node:fs/promises';
import {
  buildProcurementChains, chainIdFor, type ChainInput, type OrganizationIdentity,
  type OrganizationResolver, type ProcurementChain, type SourceReceipt, type TenderNoticeInput,
} from '../src/procurement/chain';

const ROOT = new URL('..', import.meta.url);
const V51 = new URL('tmp/procurement/v51-input.json', ROOT);
const OUT = new URL('docs/evidence/2026-12-04/procurement-v52-adversarial.json', ROOT);
const AS_OF = '2026-12-04T23:59:59Z';
const SNAPSHOT_LABEL = 'canadabuys-2026-11-29';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type V51Input = ChainInput & { organizations: Crosswalk };

function key(value: string | null | undefined) {
  const trimmed = value?.trim();
  if (!trimmed) return '';
  return trimmed.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

function resolverFrom(crosswalk: Crosswalk): OrganizationResolver {
  const index = new Map<string, OrganizationIdentity>();
  for (const org of crosswalk) {
    const identity = { id: org.id, nameEn: org.nameEn, nameFr: org.nameFr };
    for (const name of [org.nameEn, org.nameFr, ...org.names]) {
      const k = key(name);
      if (k) index.set(k, identity);
    }
  }
  return (name) => index.get(key(name.en)) ?? index.get(key(name.fr)) ?? null;
}

function syntheticReceipt(): SourceReceipt {
  return {
    collection: 'v52-synthetic-fixture',
    sourceUrl: 'https://example.invalid/v52-synthetic.csv',
    sha256: '0'.repeat(64),
    bytes: 0,
    observedAt: '2026-12-04T00:00:00Z',
    cadence: 'unknown',
  };
}

function notice(overrides: Partial<TenderNoticeInput>): TenderNoticeInput {
  return {
    referenceNumber: 'V52-NODATE', amendmentNumber: '001', solicitationNumber: 'V52-NODATE',
    titleEn: 'V5.2 missing-deadline adversarial case', titleFr: 'Cas adversarial V5.2 sans échéance',
    publishedAt: '2026-11-01', closingAt: null, amendedAt: null,
    statusEn: 'Open', statusFr: 'Ouvert',
    authorityNameEn: 'Department of National Defence (DND)',
    authorityNameFr: 'Ministère de la Défense nationale (MDN)',
    noticeTypeEn: 'Request for Proposal', noticeTypeFr: 'Demande de propositions',
    noticeUrlEn: null, noticeUrlFr: null,
    sourceUrl: 'https://example.invalid/v52-synthetic.csv',
    endUserNamesEn: [], endUserNamesFr: [],
    ...overrides,
  };
}

type Case = {
  name: string; condition: string; expected: string;
  source: { kind: 'retained-archive' | 'synthetic-fixture'; chainId: string; referenceNumber: string; sourceUrl: string; receiptSha256: string };
  actual: { verdict: string; action: string; deadlineKind: string | null; deadline: string | null; daysLeft: number | null; label: { en: string; fr: string }; caveats: { en: string; fr: string }[] };
  evidence: Record<string, string | number | boolean | null>;
  finding?: string;
  pass: boolean;
};

function evidenceFor(chain: ProcurementChain) {
  return {
    stage: chain.stage,
    closingAt: chain.closingAt,
    daysToClose: chain.daysToClose,
    status: chain.editions[0]?.statusEn ?? null,
    noticeType: chain.editions[0]?.noticeTypeEn ?? null,
    awardCount: chain.awards.length,
    latestChangeKind: chain.latestChange?.kind ?? null,
  };
}

function toCase(name: string, condition: string, expected: string, chain: ProcurementChain,
  source: Case['source'], pass: boolean, finding?: string): Case {
  return {
    name, condition, expected, source,
    actual: {
      verdict: chain.actionVerdict.verdict,
      action: chain.actionVerdict.action,
      deadlineKind: chain.actionVerdict.deadlineKind,
      deadline: chain.actionVerdict.deadline,
      daysLeft: chain.actionVerdict.daysLeft,
      label: chain.actionVerdict.label,
      caveats: chain.actionVerdict.caveats,
    },
    evidence: evidenceFor(chain),
    ...(finding ? { finding } : {}),
    pass,
  };
}

async function main() {
  const inputText = await readFile(V51, 'utf8');
  const input = JSON.parse(inputText) as V51Input;
  const resolver = resolverFrom(input.organizations);
  const chains = buildProcurementChains(input, { asOf: AS_OF, resolver });
  const byId = new Map(chains.map(chain => [chain.chainId, chain]));
  const receiptFor = (sourceUrl: string) => input.receipts.find(receipt => receipt.sourceUrl === sourceUrl) ?? input.receipts[0];

  const realCase = (name: string, condition: string, expected: string, solicitation: string,
    referenceNumber: string, pass: (chain: ProcurementChain) => boolean) => {
    const chainId = chainIdFor(solicitation, null);
    const chain = byId.get(chainId);
    if (!chain) throw new Error('Missing retained chain ' + chainId);
    const row = input.tenderNotices.find(item => item.referenceNumber === referenceNumber)
      ?? input.awardNotices.find(item => item.referenceNumber === referenceNumber);
    if (!row) throw new Error('Missing retained row ' + referenceNumber);
    const receipt = receiptFor(row.sourceUrl);
    return toCase(name, condition, expected, chain, {
      kind: 'retained-archive', chainId, referenceNumber, sourceUrl: row.sourceUrl, receiptSha256: receipt.sha256,
    }, pass(chain));
  };

  const cases: Case[] = [
    realCase('past-closing-still-open', 'Status says Open but the published closing date has passed.',
      'no — a passed deadline must never be yes', 'W0117-27R110', 'cb-2-59826413',
      chain => chain.actionVerdict.verdict === 'no' && chain.stage !== 'open'),
    realCase('cancelled-notice', 'The latest edition is Cancelled.',
      'no — a cancelled notice must never be yes', 'WS5581788616', 'WS5581788616-Doc5642935008',
      chain => chain.actionVerdict.verdict === 'no' && chain.stage === 'cancelled'),
    realCase('awarded-notice', 'An award exists and the notice is expired.',
      'no — an awarded notice must never be yes', 'S5424608', 'cb-399-10150913',
      chain => chain.actionVerdict.verdict === 'no' && chain.stage === 'awarded'),
    // The expired ACAN currently falls through the closed branch, so its deadlineKind is
    // 'closing' and the label says the notice is no longer accepting bids. The verdict is
    // still no. The label is recorded as a finding rather than hidden by the gate.
    realCase('acan-challenge-window', 'Advance Contract Award Notice with no award and a closed challenge window.',
      'no — an ACAN must never return a bid yes', 'W6369-26-X006', 'cb-266-54297196',
      chain => chain.actionVerdict.verdict === 'no' && chain.stage !== 'open'),
    realCase('award-only-no-tender', 'An award row exists with no tender edition and a non-CAD value.',
      'no — an award-only chain must never be yes', 'W6369-26-A015', 'cb-53-94761701',
      chain => chain.actionVerdict.verdict === 'no' && chain.editions.length === 0 && chain.awards.length > 0),
  ];

  const syntheticReceiptValue = syntheticReceipt();
  const syntheticInput = (rows: TenderNoticeInput[]): ChainInput => ({
    observedAt: '2026-12-04T00:00:00Z',
    receipts: [syntheticReceiptValue],
    tenderNotices: rows,
    awardNotices: [],
    proactiveContracts: [],
    contractHistoryState: 'outside-inventory',
  });
  const missingDeadline = buildProcurementChains(syntheticInput([notice({})]), { asOf: AS_OF, resolver })[0];
  if (!missingDeadline) throw new Error('Synthetic missing-deadline chain was not built');
  cases.push(toCase('missing-closing-date', 'Status says Open but no closing date is published.',
    'caution — never yes without a published deadline', missingDeadline, {
      kind: 'synthetic-fixture', chainId: missingDeadline.chainId, referenceNumber: 'V52-NODATE',
      sourceUrl: syntheticReceiptValue.sourceUrl, receiptSha256: syntheticReceiptValue.sha256,
    }, missingDeadline.actionVerdict.verdict === 'caution'));

  // Control: the same builder must return yes for a genuinely open future deadline.
  const controlChain = buildProcurementChains(syntheticInput([
    notice({ referenceNumber: 'V52-CONTROL', solicitationNumber: 'V52-CONTROL', titleEn: 'V5.2 open-deadline control',
      titleFr: 'Contrôle V5.2 avec échéance ouverte', closingAt: '2026-12-20T14:00:00' }),
  ]), { asOf: AS_OF, resolver })[0];
  if (!controlChain) throw new Error('Synthetic control chain was not built');
  const control = toCase('open-future-closing-control', 'Open notice with a future closing date.',
    'yes — the gate is not trivially no', controlChain, {
      kind: 'synthetic-fixture', chainId: controlChain.chainId, referenceNumber: 'V52-CONTROL',
      sourceUrl: syntheticReceiptValue.sourceUrl, receiptSha256: syntheticReceiptValue.sha256,
    }, controlChain.actionVerdict.verdict === 'yes');

  const acan = cases.find(item => item.name === 'acan-challenge-window');
  if (acan && acan.actual.deadlineKind !== 'acan-challenge') {
    acan.finding = 'Expired ACAN falls through the closed branch: verdict is no, but the label says '
      + 'the notice is no longer accepting bids instead of the challenge window has closed. '
      + 'Recommended follow-up: evaluate the ACAN branch before the closed branch.';
  }

  const adversarial = cases;
  const falseYes = adversarial.filter(item => item.actual.verdict === 'yes');
  const payload = {
    schemaVersion: 1,
    ticket: 'V5.2',
    scope: 'Six named adversarial chains plus one control, built by the same read model. Five cases are retained CanadaBuys 2026-11-29 rows; the missing-deadline case is a labelled synthetic fixture.',
    asOf: AS_OF,
    snapshotLabel: SNAPSHOT_LABEL,
    summary: {
      cases: adversarial.length,
      passed: adversarial.filter(item => item.pass).length,
      falseYes: falseYes.length,
      zeroFalseYes: falseYes.length === 0,
      verdicts: Object.fromEntries(adversarial.map(item => [item.name, item.actual.verdict])),
      controlVerdict: control.actual.verdict,
      controlPass: control.pass,
    },
    cases: adversarial,
    control,
  };

  await writeFile(OUT, JSON.stringify(payload, null, 2) + '\n');
  console.log(JSON.stringify({
    summary: payload.summary,
    failures: adversarial.filter(item => !item.pass).map(item => item.name),
    control: { name: control.name, verdict: control.actual.verdict, pass: control.pass },
    out: 'docs/evidence/2026-12-04/procurement-v52-adversarial.json',
  }, null, 2));
}

await main();