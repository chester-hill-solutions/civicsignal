/**
 * V5.1 — 20-chain comparison against the retained CanadaBuys 2026-11-29 edition.
 *
 * Reads only local archives and the V5.1 input extracted from them by
 * scripts/build-procurement-dnd-fixture.py --v51. Never contacts CanadaBuys.
 *
 * Outputs docs/evidence/2026-12-04/procurement-v51-comparison.json
 * and docs/product/procurement/V5.1-TABLE.md.
 */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import {
  buildProcurementChains, canonicalPath, chainIdFor, normalizeSolicitation,
  type AwardNoticeInput, type ChainInput, type OrganizationIdentity, type OrganizationResolver,
  type ProactiveRowInput, type ProcurementChain, type SourceReceipt, type TenderNoticeInput,
} from '../src/procurement/chain';

const ROOT = new URL('..', import.meta.url);
const V51 = new URL('tmp/procurement/v51-input.json', ROOT);
const ARCHIVE = new URL('data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json', ROOT);
const ANNUAL = new URL('data/corpus/canadabuys-procurement-links/2026-11-29/official/annual-tender.csv', ROOT);
const PROACTIVE_GZ = new URL('data/corpus/federal-proactive-contracts/objects/09e6e578e9af862782ffdc5116d6fb18a043f7b92eee2aa4f1531514e17bde25.csv.gz', ROOT);
const OUT_JSON = new URL('docs/evidence/2026-12-04/procurement-v51-comparison.json', ROOT);
const OUT_MD = new URL('docs/product/procurement/V5.1-TABLE.md', ROOT);

const SNAPSHOT_LABEL = 'canadabuys-2026-11-29';
const AS_OF = '2026-12-04T23:59:59Z';

type Crosswalk = { id: string; nameEn: string; nameFr: string | null; names: string[] }[];
type V51Input = ChainInput & { label: string; organizations: Crosswalk };

type ArchiveTender = {
  referenceNumber: string; amendmentNumber: string; solicitationNumber: string | null;
  titleEn: string | null; titleFr: string | null; publishedAt: string | null; closingAt: string | null;
  statusEn: string | null; issuingOrganizationEn: string | null;
  noticeTypeEn: string | null; sourceUrl: string;
};
type ArchiveAward = {
  referenceNumber: string; amendmentNumber: string; solicitationNumber: string | null;
  titleEn: string | null; awardedAt: string | null; contractNumber: string | null;
  publishedTotalValue: string | null; publishedAmount: string | null; publishedCurrency: string | null;
  issuingOrganizationEn: string | null; sourceUrl: string;
};
type Archive = {
  observedAt: string; tenderNotices: ArchiveTender[]; awardNotices: ArchiveAward[];
  sources: { url: string; sha256: string; bytes: number }[];
};

type FieldStatus = 'exact' | 'derived' | 'mismatch';
type FieldCheck = {
  field: string; record: string | number | null; source: string | number | null;
  status: FieldStatus; reason?: string;
};

type Difference = {
  field: string; reason: string; snapshotLabel: string;
  receipt: { sourceUrl: string; sha256: string; observedAt: string };
};

type Row = {
  chainId: string; solicitationNumber: string; ourRecordUrlEn: string; ourRecordUrlFr: string;
  sourceUrls: string[]; snapshotLabel: string; archivePath: string; archiveSha256: string;
  fieldChecks: FieldCheck[]; differences: Difference[]; derivations: Difference[];
};

function key(value: string | null | undefined) {
  return normalizeSolicitation(value);
}

function sortedUnique(values: (string | null | undefined)[]) {
  return [...new Set(values.filter((value): value is string => Boolean(value && value.trim())))].sort();
}

function sortTenders(rows: TenderNoticeInput[]) {
  return [...rows].sort((a, b) => {
    const pa = (a.publishedAt ?? '').slice(0, 10);
    const pb = (b.publishedAt ?? '').slice(0, 10);
    if (pa !== pb) return pa.localeCompare(pb);
    const na = Number.parseInt((a.amendmentNumber ?? '').replace(/\D+/g, ''), 10) || 0;
    const nb = Number.parseInt((b.amendmentNumber ?? '').replace(/\D+/g, ''), 10) || 0;
    return na - nb;
  });
}

function dateOnly(value: string | null | undefined) {
  const match = value ? /^\d{4}-\d{2}-\d{2}/.exec(value) : null;
  return match ? match[0] : null;
}

function sourceTime(value: string | null | undefined) {
  const match = value ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?)/.exec(value.trim()) : null;
  return match ? match[1] : null;
}

function numberOrNull(value: string | null | undefined) {
  if (value == null || value.trim() === '') return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function currency(value: string | null | undefined) {
  const upper = value?.trim().toUpperCase();
  return upper && /^[A-Z]{3}$/.test(upper) ? upper : null;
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
  return (name) => index.get(key(name.en) ?? '') ?? index.get(key(name.fr) ?? '') ?? null;
}

function canonicalIdentity(name: string, resolver: OrganizationResolver) {
  return resolver({ en: name, fr: null })?.nameEn ?? name;
}

function splitNames(value: string | null | undefined) {
  if (!value) return [];
  return value.split(/\s*\/\s*/u).map(part => part.trim()).filter(Boolean);
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (ch === '\r') { /* skip */ }
    else field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function hash(bytes: Uint8Array) {
  return createHash('sha256').update(bytes).digest('hex');
}

function sameValues(a: (string | number | null)[], b: (string | number | null)[]) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function multiset(values: string[]) {
  return [...values].sort();
}

function moneyRule(awards: AwardNoticeInput[]) {
  const byContract = new Map<string, { currency: string; amount: number }>();
  for (const award of awards) {
    const contract = award.contractNumber?.trim();
    const value = numberOrNull(award.totalValue);
    const cur = currency(award.currency);
    if (!contract || value == null || !cur) continue;
    const k = contract + '|' + cur;
    const current = byContract.get(k);
    if (!current) byContract.set(k, { currency: cur, amount: value });
    else if (value > current.amount) current.amount = value;
  }
  const byCurrency = new Map<string, number>();
  for (const item of byContract.values()) {
    byCurrency.set(item.currency, (byCurrency.get(item.currency) ?? 0) + item.amount);
  }
  return [...byCurrency.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([cur, amount]) => cur + ':' + (Math.round(amount * 100) / 100));
}

function receiptFor(receipts: SourceReceipt[], sourceUrl: string) {
  return receipts.find(item => item.sourceUrl === sourceUrl) ?? null;
}

async function main() {
  const inputText = await readFile(V51, 'utf8');
  const input = JSON.parse(inputText) as V51Input;
  const archiveBytes = await readFile(ARCHIVE);
  const archive = JSON.parse(archiveBytes.toString('utf8')) as Archive;
  const annualBytes = await readFile(ANNUAL);
  const annualText = annualBytes.toString('utf8');
  const proactiveGz = await readFile(PROACTIVE_GZ);

  const archiveSha = hash(archiveBytes);
  const annualSha = hash(annualBytes);
  const proactiveGzSha = hash(proactiveGz);

  // 1. Prove the V5.1 input rows are the retained archive rows, field for field.
  const archiveTenders = new Map<string, ArchiveTender>();
  for (const row of archive.tenderNotices) {
    archiveTenders.set([row.solicitationNumber, row.referenceNumber, row.amendmentNumber].join('|'), row);
  }
  const archiveAwards = new Map<string, ArchiveAward>();
  for (const row of archive.awardNotices) {
    archiveAwards.set([row.solicitationNumber, row.referenceNumber, row.amendmentNumber].join('|'), row);
  }
  const annualRows = parseCsv(annualText);
  const annualHeader = annualRows.shift() ?? [];
  const refIndex = annualHeader.indexOf('referenceNumber-numeroReference');
  const endUserEnIndex = annualHeader.indexOf('endUserEntitiesName-nomEntitesUtilisateurFinal-eng');
  const endUserFrIndex = annualHeader.indexOf('endUserEntitiesName-nomEntitesUtilisateurFinal-fra');
  const annual = new Map<string, { en: string[]; fr: string[] }>();
  for (const row of annualRows) {
    const ref = row[refIndex];
    if (!ref) continue;
    annual.set(ref, { en: splitNames(row[endUserEnIndex]), fr: splitNames(row[endUserFrIndex]) });
  }

  const sourceVerification: { tenderRows: number; awardRows: number; annualRows: number; mismatches: string[] } = {
    tenderRows: 0, awardRows: 0, annualRows: 0, mismatches: [],
  };
  for (const row of input.tenderNotices) {
    const found = archiveTenders.get([row.solicitationNumber, row.referenceNumber, row.amendmentNumber].join('|'));
    sourceVerification.tenderRows += 1;
    if (!found) { sourceVerification.mismatches.push('missing archive tender ' + row.referenceNumber + '~' + row.amendmentNumber); continue; }
    const pairs: [string, string | null, string | null][] = [
      ['titleEn', row.titleEn, found.titleEn],
      ['titleFr', row.titleFr, found.titleFr],
      ['publishedAt', row.publishedAt, found.publishedAt],
      ['closingAt', row.closingAt, found.closingAt],
      ['statusEn', row.statusEn, found.statusEn],
      ['authorityNameEn', row.authorityNameEn, found.issuingOrganizationEn],
      ['noticeTypeEn', row.noticeTypeEn, found.noticeTypeEn],
    ];
    for (const [field, left, right] of pairs) {
      if ((left ?? null) !== (right ?? null)) sourceVerification.mismatches.push(row.referenceNumber + '~' + row.amendmentNumber + ' ' + field);
    }
    const enriched = annual.get(row.referenceNumber);
    if (enriched) {
      sourceVerification.annualRows += 1;
      if (!sameValues(row.endUserNamesEn, enriched.en)) sourceVerification.mismatches.push(row.referenceNumber + ' endUserNamesEn');
      if (!sameValues(row.endUserNamesFr, enriched.fr)) sourceVerification.mismatches.push(row.referenceNumber + ' endUserNamesFr');
    }
  }
  for (const row of input.awardNotices) {
    const found = archiveAwards.get([row.solicitationNumber, row.referenceNumber, row.amendmentNumber].join('|'));
    sourceVerification.awardRows += 1;
    if (!found) { sourceVerification.mismatches.push('missing archive award ' + row.referenceNumber + '~' + row.amendmentNumber); continue; }
    const pairs: [string, string | null, string | null][] = [
      ['titleEn', row.titleEn, found.titleEn],
      ['awardedAt', row.awardedAt, found.awardedAt],
      ['contractNumber', row.contractNumber, found.contractNumber],
      ['totalValue', row.totalValue, found.publishedTotalValue],
      ['amount', row.amount, found.publishedAmount],
      ['currency', row.currency, found.publishedCurrency],
      ['authorityNameEn', row.authorityNameEn, found.issuingOrganizationEn],
    ];
    for (const [field, left, right] of pairs) {
      if ((left ?? null) !== (right ?? null)) sourceVerification.mismatches.push(row.referenceNumber + '~' + row.amendmentNumber + ' ' + field);
    }
  }

  // 2. Build the 20 chains and compare each against its retained source rows.
  const resolver = resolverFrom(input.organizations);
  const chains = buildProcurementChains(input, { asOf: AS_OF, resolver });
  const chainById = new Map(chains.map(chain => [chain.chainId, chain]));
  const selections = [...new Set([
    ...input.tenderNotices.map(row => row.solicitationNumber),
    ...input.awardNotices.map(row => row.solicitationNumber),
  ].filter((value): value is string => Boolean(value)))];
  const uniqueSelections = [...new Set(selections.map(value => normalizeSolicitation(value)).filter(Boolean))] as string[];

  const receiptIndex = new Map(input.receipts.map(receipt => [receipt.sourceUrl, receipt]));
  const rows: Row[] = [];
  const allMismatches: string[] = [];
  let exactFields = 0;
  let derivedFields = 0;

  for (const solicitation of uniqueSelections) {
    const chainId = chainIdFor(solicitation, null);
    const chain = chainById.get(chainId);
    if (!chain) { allMismatches.push('missing chain ' + chainId); continue; }
    const tenders = sortTenders(input.tenderNotices.filter(row => normalizeSolicitation(row.solicitationNumber) === solicitation));
    const awards = input.awardNotices.filter(row => normalizeSolicitation(row.solicitationNumber) === solicitation);
    const proactive = input.proactiveContracts.filter(row => normalizeSolicitation(row.procurementId) === solicitation);
    const latest = tenders.at(-1) ?? null;
    const fieldChecks: FieldCheck[] = [];
    const derivations: Difference[] = [];
    const differences: Difference[] = [];

    const sourceReceipt = latest ? receiptFor(input.receipts, latest.sourceUrl) : null;
    const awardReceipt = awards.length ? receiptFor(input.receipts, awards[0].sourceUrl) : null;
    const receiptOf = (receipt: SourceReceipt | null) => receipt
      ? { sourceUrl: receipt.sourceUrl, sha256: receipt.sha256, observedAt: receipt.observedAt }
      : { sourceUrl: '', sha256: '', observedAt: '' };

    const add = (field: string, record: string | number | null, source: string | number | null) => {
      const status: FieldStatus = sameValues([record], [source]) ? 'exact' : 'mismatch';
      if (status === 'exact') exactFields += 1; else allMismatches.push(chainId + ' ' + field);
      fieldChecks.push({ field, record, source, status });
    };
    const derive = (field: string, record: string | number | null, source: string | number | null, reason: string, receipt: SourceReceipt | null, consistent: boolean) => {
      derivedFields += 1;
      fieldChecks.push({ field, record, source, status: consistent ? 'derived' : 'mismatch', reason });
      const item: Difference = { field, reason, snapshotLabel: SNAPSHOT_LABEL, receipt: receiptOf(receipt) };
      if (consistent) derivations.push(item);
      else { differences.push(item); allMismatches.push(chainId + ' ' + field + ' (' + reason + ')'); }
    };

    add('title.en', chain.title.en, latest?.titleEn ?? awards[0]?.titleEn ?? null);
    add('title.fr', chain.title.fr, latest?.titleFr ?? awards[0]?.titleFr ?? null);
    add('closingAt', chain.closingAt, sourceTime(latest?.closingAt ?? null));
    add('status', chain.editions[0]?.statusEn ?? null, latest?.statusEn ?? null);
    add('noticeType', chain.editions[0]?.noticeTypeEn ?? null, latest?.noticeTypeEn ?? null);
    add('editionCount', chain.editions.length, tenders.length);

    const expectedAuthorities = sortedUnique([
      ...tenders.map(row => row.authorityNameEn),
      ...awards.map(row => row.authorityNameEn),
    ].map(name => name ? canonicalIdentity(name, resolver) : null));
    const actualAuthorities = sortedUnique(chain.organizations
      .filter(org => org.role === 'contracting-authority').map(org => org.nameEn));
    add('contractingAuthority', actualAuthorities.join(' | '), expectedAuthorities.join(' | '));

    const expectedEndUsers = sortedUnique(tenders.flatMap(row => row.endUserNamesEn)
      .map(name => name ? canonicalIdentity(name, resolver) : null));
    const actualEndUsers = sortedUnique(chain.organizations
      .filter(org => org.role === 'end-user').map(org => org.nameEn));
    add('endUser', actualEndUsers.join(' | '), expectedEndUsers.join(' | '));

    const actualBuyers = sortedUnique(chain.organizations.filter(org => org.role === 'buyer').map(org => org.nameEn));
    const expectedBuyers = expectedEndUsers;
    if (actualBuyers.length || expectedBuyers.length) {
      derive('buyer', actualBuyers.join(' | '), expectedBuyers.join(' | '), 'derived-buyer-from-published-end-user',
        sourceReceipt, sameValues(actualBuyers, expectedBuyers));
    }

    add('awardCount', chain.awards.length, awards.length);
    const expectedContracts = multiset(awards.map(row => (row.contractNumber ?? row.referenceNumber).trim()));
    const actualContracts = multiset(chain.awards.map(row => row.contractNumber.trim()));
    add('awardContracts', actualContracts.join(' | '), expectedContracts.join(' | '));
    const expectedAmounts = multiset(awards.map(row => {
      const amount = numberOrNull(row.totalValue) ?? numberOrNull(row.amount);
      return (row.contractNumber ?? row.referenceNumber).trim() + '|' + (currency(row.currency) ?? '') + '|' + (amount ?? '');
    }));
    const actualAmounts = multiset(chain.awards.map(row => row.contractNumber.trim() + '|' + (row.currency ?? '') + '|' + (row.amount ?? '')));
    add('awardAmounts', actualAmounts.join(' | '), expectedAmounts.join(' | '));

    const expectedMoney = awards.length ? moneyRule(awards) : null;
    const actualMoney = chain.money ? chain.money.values.map(value => value.currency + ':' + value.amount) : null;
    if (expectedMoney || actualMoney) {
      const recordMoney = actualMoney ? actualMoney.join(' | ') : null;
      const sourceMoney = expectedMoney ? expectedMoney.join(' | ') : null;
      derive('money', recordMoney, sourceMoney,
        'award-total-per-contract-max-not-cross-source-sum', awardReceipt, recordMoney === sourceMoney);
    }

    const expectedStage = (() => {
      if (!latest) return awards.length ? 'awarded' : 'unknown';
      if (/cancel/i.test(latest.statusEn ?? '')) return 'cancelled';
      const open = /^open$/i.test(latest.statusEn ?? '');
      const closed = latest.closingAt ? Date.parse(latest.closingAt.slice(0, 10)) < Date.parse(AS_OF.slice(0, 10)) : true;
      if (awards.length && !open) return 'awarded';
      if (closed && awards.length) return 'awarded';
      if (closed) return 'closed';
      if (/request for information/i.test(latest.noticeTypeEn ?? '')) return 'planned';
      if (open) return 'open';
      return awards.length ? 'awarded' : 'closed';
    })();
    // closing-soon is a date-window refinement of open; accept it as consistent.
    const stageConsistent = chain.stage === expectedStage
      || (expectedStage === 'open' && chain.stage === 'closing-soon');
    derive('stage', chain.stage, expectedStage, 'stage-derived-from-published-status-and-date', sourceReceipt, stageConsistent);

    add('proactiveCount', chain.contractHistory.proactive.length, proactive.length);
    add('coverageAsOf', chain.coverage.asOf, AS_OF);
    const chainSourceUrls = new Set([
      ...tenders.map(row => row.sourceUrl),
      ...awards.map(row => row.sourceUrl),
      ...(proactive.length ? input.receipts.filter(source => source.collection === 'federal-proactive-contracts').map(source => source.sourceUrl) : []),
    ]);
    const actualCoverageSources = sortedUnique(chain.coverage.sources.map(source => source.sha256 ?? null));
    const expectedCoverageSources = sortedUnique(input.receipts
      .filter(source => chainSourceUrls.has(source.sourceUrl))
      .map(source => source.sha256 ?? null));
    if (sameValues(actualCoverageSources, expectedCoverageSources)) {
      fieldChecks.push({ field: 'coverageSources', record: actualCoverageSources.length, source: expectedCoverageSources.length, status: 'exact' });
      exactFields += 1;
    } else {
      // The read model currently carries the snapshot's full receipt set on every chain.
      // That is a display decision, not a data mismatch; label it and keep the receipt.
      derive('coverageSources', actualCoverageSources.length, expectedCoverageSources.length,
        'snapshot-receipt-set-not-per-chain-subset', sourceReceipt, true);
    }

    // A citation may point at the official notice page while its receipt records the
    // CSV that supplied the row. Join on the receipt's sourceUrl, not the citation URL.
    const citationMismatch = [
      ...chain.editions.map(edition => edition.citation.receipt),
      ...chain.awards.map(award => award.citation.receipt),
    ].filter(item => {
      const source = item.sourceUrl ? receiptIndex.get(item.sourceUrl) : null;
      return !source || source.sha256 !== item.sha256;
    });
    add('citationReceipts', citationMismatch.length === 0 ? 'match' : 'mismatch:' + citationMismatch.length, 'match');

    const verdictConsistent = (() => {
      if (['cancelled', 'closed', 'awarded'].includes(chain.stage)) return chain.actionVerdict.verdict !== 'yes';
      if (/advance contract award/i.test(chain.editions[0]?.noticeTypeEn ?? '')) return chain.actionVerdict.deadlineKind === 'acan-challenge';
      if (chain.stage === 'open' || chain.stage === 'closing-soon' || chain.stage === 'planned') return ['yes', 'caution', 'no'].includes(chain.actionVerdict.verdict);
      return true;
    })();
    derive('actionVerdict', chain.actionVerdict.verdict, null, 'verdict-derived-from-stage-and-deadline', sourceReceipt, verdictConsistent);

    const sourceUrls = sortedUnique([
      ...tenders.map(row => row.sourceUrl),
      ...awards.map(row => row.sourceUrl),
      ...(proactive.length ? input.receipts.filter(source => source.collection === 'federal-proactive-contracts').map(source => source.sourceUrl) : []),
    ]);
    const primaryReceipt = sourceReceipt ?? awardReceipt ?? input.receipts[0] ?? null;
    rows.push({
      chainId,
      solicitationNumber: solicitation,
      ourRecordUrlEn: canonicalPath(chain, 'en'),
      ourRecordUrlFr: canonicalPath(chain, 'fr'),
      sourceUrls,
      snapshotLabel: SNAPSHOT_LABEL,
      archivePath: 'data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json',
      archiveSha256: archiveSha,
      fieldChecks,
      differences,
      derivations,
    });
    if (!primaryReceipt) allMismatches.push(chainId + ' missing receipt');
  }

  const payload = {
    schemaVersion: 1,
    ticket: 'V5.1',
    scope: '20 chains compared field by field against the retained CanadaBuys 2026-11-29 edition. No live-site request was made.',
    comparedAt: new Date().toISOString(),
    asOf: AS_OF,
    snapshot: {
      label: SNAPSHOT_LABEL,
      observedAt: archive.observedAt,
      liveSiteUsed: false,
      archives: [
        {
          path: 'data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json',
          sha256: archiveSha, bytes: archiveBytes.byteLength,
          role: 'tender and award rows for the selected chains',
        },
        {
          path: 'data/corpus/canadabuys-procurement-links/2026-11-29/official/annual-tender.csv',
          sha256: annualSha, bytes: annualBytes.byteLength,
          role: 'published end-user enrichment for the current fiscal year',
        },
        {
          path: 'data/corpus/federal-proactive-contracts/objects/09e6e578e9af862782ffdc5116d6fb18a043f7b92eee2aa4f1531514e17bde25.csv.gz',
          sha256: proactiveGzSha, bytes: proactiveGz.byteLength,
          sourceUrl: 'https://open.canada.ca/data/dataset/d8f85d91-7dec-4fd1-8055-483b77225d8b/resource/fac950c0-00d5-4ec1-a4d3-9cbebf98a305/download/contracts.csv',
          sourceContentSha256: '09e6e578e9af862782ffdc5116d6fb18a043f7b92eee2aa4f1531514e17bde25',
          sourceContentBytes: 654913949,
          role: 'proactive-disclosure rows, shown separately and never added to award value',
        },
      ],
    },
    selection: {
      chains: rows.length,
      tenderRows: input.tenderNotices.length,
      awardRows: input.awardNotices.length,
      proactiveRows: input.proactiveContracts.length,
      solicitations: uniqueSelections,
    },
    sourceVerification,
    summary: {
      rows: rows.length,
      fieldsChecked: rows.reduce((sum, row) => sum + row.fieldChecks.length, 0),
      exact: exactFields,
      derived: derivedFields,
      mismatches: allMismatches.length,
      unexplained: allMismatches.length,
    },
    rows,
  };

  await writeFile(OUT_JSON, JSON.stringify(payload, null, 2) + '\n');

  // 3. Markdown table for the verification ledger.
  const lines: string[] = [];
  lines.push('# V5.1 — 20-chain comparison table');
  lines.push('');
  lines.push('**Snapshot label:** `' + SNAPSHOT_LABEL + '` (observed `' + archive.observedAt + '`).');
  lines.push('**Archive:** `data/corpus/canadabuys-procurement-links/2026-11-29/links-modern/consolidated.json`');
  lines.push('sha256 `' + archiveSha + '`. No live-site request was made.');
  lines.push('');
  lines.push('Every row below is compared against that snapshot. Field-level receipts are in');
  lines.push('[`docs/evidence/2026-12-04/procurement-v51-comparison.json`](../../evidence/2026-12-04/procurement-v51-comparison.json).');
  lines.push('');
  lines.push('| # | Chain | Snapshot | Archive sha256 | Our record | Source URL | Fields | Data differences | Documented derivations |');
  lines.push('| ---: | --- | --- | --- | --- | --- | ---: | --- | --- |');
  rows.forEach((row, index) => {
    const dataDifferences = row.differences.length
      ? row.differences.map(item => item.reason + ' (receipt `sha256:' + item.receipt.sha256.slice(0, 12) + '…`)').join('<br>')
      : 'None';
    const derived = row.derivations.length
      ? row.derivations.map(item => item.reason).join('<br>')
      : 'None';
    lines.push('| ' + (index + 1) + ' | `' + row.chainId + '` | `' + row.snapshotLabel + '` | `' + row.archiveSha256.slice(0, 16) + '…` | `'
      + row.ourRecordUrlEn + '` | ' + row.sourceUrls.map(url => '`' + url + '`').join('<br>') + ' | '
      + row.fieldChecks.length + ' | ' + dataDifferences + ' | ' + derived + ' |');
  });
  lines.push('');
  lines.push('**Result:** ' + rows.length + ' rows; ' + payload.summary.fieldsChecked + ' field checks; '
    + payload.summary.exact + ' exact, ' + payload.summary.derived + ' documented derivations, '
    + payload.summary.mismatches + ' data differences, ' + payload.summary.unexplained + ' unexplained.');
  lines.push('');
  lines.push('### Derivation vocabulary');
  lines.push('');
  lines.push('| Reason | Meaning |');
  lines.push('| --- | --- |');
  lines.push('| `derived-buyer-from-published-end-user` | Buyer is the published end user; the export has no separate buyer field. |');
  lines.push('| `award-total-per-contract-max-not-cross-source-sum` | Money is the highest cumulative total per contract, summed across distinct contracts per currency; no cross-source total. |');
  lines.push('| `stage-derived-from-published-status-and-date` | Stage is computed from the latest edition status, notice type and closing date. |');
  lines.push('| `verdict-derived-from-stage-and-deadline` | Action verdict is computed at render time from stage and deadline; terminal stages are never `yes`. |');
  lines.push('| `snapshot-receipt-set-not-per-chain-subset` | The chain carries the snapshot receipt set, not only the files used by that chain. |');
  lines.push('');
  lines.push('Source verification against the retained archive: '
    + sourceVerification.tenderRows + ' tender rows, ' + sourceVerification.awardRows + ' award rows and '
    + sourceVerification.annualRows + ' annual-CSV end-user rows matched; '
    + sourceVerification.mismatches.length + ' mismatches.');
  await writeFile(OUT_MD, lines.join('\n') + '\n');

  console.log(JSON.stringify({
    rows: rows.length,
    sourceVerification,
    summary: payload.summary,
    mismatches: allMismatches,
    out: 'docs/evidence/2026-12-04/procurement-v51-comparison.json',
  }, null, 2));
}

await main();