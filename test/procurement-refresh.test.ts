import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Sha256 } from '../services/procurement-refresh/sha256';
import {
  acceptedOrg, assertIdentity, CROSSWALK, csvRows, endUsersOf, keepAward, keepProactive, keepTender,
  mapProactiveRow, mapTenderRow, PROACTIVE_OWNER_ORGS, resolverFrom, validateTime,
} from '../services/procurement-refresh/consolidate';
import { runRefresh } from '../services/procurement-refresh/worker';
import {
  collectProcurementGarbage, listChains, PROCUREMENT_SCHEMA_SQL, readChain, readProcurementMaterialization,
  readChainPage,
  writeChain, writeProcurementMaterialization, type ProcurementDatabase, type ProcurementMaterializationPointer,
} from '../src/procurement/store';
import { testD1 } from './helpers/d1';

const shaOf = (...parts: string[]) => {
  const sha = new Sha256();
  for (const part of parts) sha.update(new TextEncoder().encode(part));
  return sha.digestHex();
};

describe('streaming SHA-256', () => {
  it('matches published vectors incl. split updates', () => {
    expect(shaOf('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(shaOf('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(shaOf('a', 'b', 'c')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(shaOf('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });
});

function streamOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>): Promise<Record<string, string>[]> {
  const rows: Record<string, string>[] = [];
  for await (const row of csvRows(stream)) rows.push(row);
  return rows;
}

describe('streaming CSV parser', () => {
  it('handles quotes, escaped quotes, CRLF and embedded newlines', async () => {
    const rows = await collect(streamOf('a,b\r\n"x,y","he said ""hi"""\r\n"line1\nline2",z\r\n'));
    expect(rows).toEqual([
      { a: 'x,y', b: 'he said "hi"' },
      { a: 'line1\nline2', b: 'z' },
    ]);
  });
});

const tenderRow = (overrides: Record<string, string>): Record<string, string> => ({
  'referenceNumber-numeroReference': 'REF1',
  'amendmentNumber-numeroModification': '1',
  'solicitationNumber-numeroSollicitation': 'SOL-1',
  'contractingEntityName-nomEntitContractante-eng': 'Department of National Defence',
  ...overrides,
});

describe('consolidation rules', () => {
  it('validates publisher date forms and rejects garbage', () => {
    expect(validateTime('2026-01-02', 'publishedAt')).toBe('2026-01-02');
    expect(validateTime('2026-01-02T03:04:05Z', 'publishedAt')).toBe('2026-01-02T03:04:05Z');
    expect(() => validateTime('not-a-date', 'publishedAt')).toThrow('Invalid CanadaBuys date');
  });

  it('enforces notice identity uniqueness per file', () => {
    const seen = new Set<string>();
    assertIdentity('R1', '1', seen, 'https://example.test/x.csv');
    expect(() => assertIdentity('R1', '1', seen, 'https://example.test/x.csv')).toThrow('Duplicate CanadaBuys identity');
  });

  it('keeps tenders by issuing org, end user, or award solicitation', () => {
    const resolver = resolverFrom(CROSSWALK);
    const base = tenderRow({});
    expect(keepTender(base, { en: [], fr: [] }, new Set(), resolver)).toBe(true);
    const pspc = tenderRow({ 'contractingEntityName-nomEntitContractante-eng': 'Public Works and Government Services Canada' });
    expect(keepTender(pspc, { en: [], fr: [] }, new Set(), resolver)).toBe(true);
    expect(keepTender(pspc, { en: ['National Defence'], fr: [] }, new Set(), resolver)).toBe(true);
    expect(keepTender(pspc, { en: [], fr: [] }, new Set(['SOL-1']), resolver)).toBe(true);
  });

  it('accepts PSPC and DND through the crosswalk and drops other departments', () => {
    const resolver = resolverFrom(CROSSWALK);
    const pspc = tenderRow({ 'contractingEntityName-nomEntitContractante-eng': 'Department of Public Works and Government Services (PSPC)' });
    const pspcFr = tenderRow({ 'contractingEntityName-nomEntitContractante-eng': '', 'contractingEntityName-nomEntitContractante-fra': 'Ministère des Travaux publics et des Services gouvernementaux (SPAC)' });
    const dnd = tenderRow({ 'contractingEntityName-nomEntitContractante-eng': 'Department of National Defence (DND)' });
    const health = tenderRow({ 'contractingEntityName-nomEntitContractante-eng': 'Health Canada' });
    expect(acceptedOrg({ en: pspc['contractingEntityName-nomEntitContractante-eng'], fr: null }, resolver)).toBe('org:pspc');
    expect(acceptedOrg({ en: null, fr: pspcFr['contractingEntityName-nomEntitContractante-fra'] }, resolver)).toBe('org:pspc');
    expect(acceptedOrg({ en: dnd['contractingEntityName-nomEntitContractante-eng'], fr: 'Ministère de la Défense nationale (MDN)' }, resolver)).toBe('org:dnd');
    expect(acceptedOrg({ en: health['contractingEntityName-nomEntitContractante-eng'], fr: null }, resolver)).toBeNull();
    expect(keepTender(health, { en: [], fr: [] }, new Set(), resolver)).toBe(false);
    expect(keepTender(pspc, { en: [], fr: [] }, new Set(), resolver)).toBe(true);
    expect(keepTender(dnd, { en: [], fr: [] }, new Set(), resolver)).toBe(true);
  });

  it('keeps PSPC awards, still keeps DND awards and drops unrelated ones', () => {
    const resolver = resolverFrom(CROSSWALK);
    const award = (issuing: string) => ({
      'referenceNumber-numeroReference': 'A1',
      'amendmentNumber-numeroModification': '1',
      'contractingEntityName-nomEntitContractante-eng': issuing,
      'contractingEntityName-nomEntitContractante-fra': '',
    });
    expect(keepAward(award('Department of Public Works and Government Services (PSPC)'), resolver)).toBe(true);
    expect(keepAward(award('Department of National Defence (DND)'), resolver)).toBe(true);
    expect(keepAward(award('Health Canada'), resolver)).toBe(false);
  });

  it('accepts the observed PSPC proactive owner_org code', () => {
    expect(PROACTIVE_OWNER_ORGS['pwgsc-tpsgc']).toBe('org:pspc');
    expect(PROACTIVE_OWNER_ORGS['dnd-mdn']).toBe('org:dnd');
    expect(keepProactive({ owner_org: 'pwgsc-tpsgc', procurement_id: 'SOL-1' }, new Set(['SOL-1']))).toBe(true);
    expect(keepProactive({ owner_org: 'pwgsc-tpsgc', procurement_id: 'SOL-OTHER' }, new Set(['SOL-1']))).toBe(false);
    expect(keepProactive({ owner_org: 'ssc-spc', procurement_id: 'SOL-1' }, new Set(['SOL-1']))).toBe(false);
    expect(keepProactive({ owner_org: 'hc', procurement_id: 'SOL-1' }, new Set(['SOL-1']))).toBe(false);
  });

  it('maps tender and proactive rows to chain inputs', () => {
    const mapped = mapTenderRow(tenderRow({ 'title-titre-eng': ' Boats ' }), 'https://example.test/t.csv', { en: ['National Defence'], fr: [] });
    expect(mapped).toMatchObject({ referenceNumber: 'REF1', titleEn: 'Boats', authorityNameEn: 'Department of National Defence', endUserNamesEn: ['National Defence'] });
    const proactive = mapProactiveRow({ reference_number: 'R1', procurement_id: 'SOL-1', owner_org: 'dnd-mdn', vendor_name: 'Acme' });
    expect(proactive).toMatchObject({ referenceNumber: 'R1', procurementId: 'SOL-1', vendorName: 'Acme' });
    expect(keepProactive({ owner_org: 'dnd-mdn', procurement_id: 'SOL-1' }, new Set(['SOL-1']))).toBe(true);
    expect(keepProactive({ owner_org: 'hc', procurement_id: 'SOL-1' }, new Set(['SOL-1']))).toBe(false);
    expect(endUsersOf({ 'endUserEntitiesName-nomEntitesUtilisateurFinal-eng': 'National Defence / PSPC' }).en)
      .toEqual(['National Defence', 'PSPC']);
  });
});

const HEADER = [
  'referenceNumber-numeroReference', 'amendmentNumber-numeroModification', 'solicitationNumber-numeroSollicitation',
  'title-titre-eng', 'title-titre-fra', 'publicationDate-datePublication', 'tenderClosingDate-appelOffresDateCloture',
  'amendmentDate-dateModification', 'tenderStatus-appelOffresStatut-eng', 'tenderStatus-appelOffresStatut-fra',
  'contractingEntityName-nomEntitContractante-eng', 'contractingEntityName-nomEntitContractante-fra',
  'noticeType-avisType-eng', 'noticeType-avisType-fra', 'noticeURL-URLavis-eng', 'noticeURL-URLavis-fra',
].join(',');

function csvOf(rows: string[][]): string {
  const esc = (v: string) => v.includes(',') ? '"' + v.replaceAll('"', '""') + '"' : v;
  return HEADER + '\n' + rows.map(row => row.map(esc).join(',')).join('\n') + '\n';
}

function tenderCsvRow(ref: string, sol: string, issuing: string, endUser = ''): string[] {
  return [ref, '1', sol, 'Title ' + sol, 'Titre ' + sol, '2026-01-02', '2026-02-01', '', 'Open', 'Ouvert',
    issuing, issuing, 'Tender', 'Appel', 'https://example.test/a', 'https://example.test/b', endUser, ''][0] ? [
    ref, '1', sol, 'Title ' + sol, 'Titre ' + sol, '2026-01-02', '2026-02-01', '', 'Open', 'Ouvert',
    issuing, issuing, 'Tender', 'Appel', 'https://example.test/a', 'https://example.test/b',
  ] : [];
}

describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('hosted refresh run', () => {
  it('rebuilds chains from stubbed sources and writes a fresh receipt', async () => {
    const fixture = testD1({ schema: PROCUREMENT_SCHEMA_SQL });
    try {
      const annual = HEADER + ',endUserEntitiesName-nomEntitesUtilisateurFinal-eng,endUserEntitiesName-nomEntitesUtilisateurFinal-fra\n'
        + [...tenderCsvRow('R1', 'SOL-1', 'Public Works and Government Services Canada', 'National Defence'), ''].slice(0, -1).join(',') + ',National Defence,\n'
        + tenderCsvRow('R2', 'SOL-2', 'Health Canada').join(',') + ',\n'
        // PSPC issuing with no DND involvement: kept only because org:pspc is accepted.
        + tenderCsvRow('R7', 'SOL-7', 'Department of Public Works and Government Services (PSPC)').join(',') + ',\n';
      const awardHeader = HEADER.replaceAll('tenderStatus-appelOffresStatut-eng', 'awardStatus-attributionStatut-eng')
        .replaceAll('tenderStatus-appelOffresStatut-fra', 'awardStatus-attributionStatut-fra')
        + ',contractNumber-numeroContrat,contractAwardDate-dateAttributionContrat,contractAmount-montantContrat,totalContractValue-valeurTotaleContrat,contractCurrency-contratMonnaie';
      const awardRow = [...tenderCsvRow('A1', 'SOL-9', 'Department of National Defence'), '', '', '', '', ''].slice(0, 18);
      awardRow[16] = 'C-9'; awardRow[17] = '2026-03-01';
      const awards = awardHeader + '\n' + awardRow.join(',') + '\n';
      const oldFiscal = csvOf([tenderCsvRow('R3', 'SOL-3', 'Department of National Defence'), tenderCsvRow('R1', 'SOL-1', 'Public Works and Government Services Canada')]);
      const headerOnly = HEADER + '\n';
      const newCsv = csvOf([tenderCsvRow('R5', 'SOL-5', 'Department of National Defence')]);
      const openCsv = csvOf([tenderCsvRow('R6', 'SOL-9', 'Health Canada')]);
      const proactiveCsv = 'reference_number,procurement_id,vendor_name,contract_value,original_value,amendment_value,contract_date,reporting_period,description_en,description_fr,owner_org\n'
        + 'R1,SOL-1,Acme,100,100,,2026-01-03,2026-01,Widget,Article,dnd-mdn\n'
        + 'R1,SOL-OTHER,Acme,100,100,,2026-01-03,2026-01,Widget,Article,dnd-mdn\n'
        + 'R7,SOL-7,Acme,100,100,,2026-01-03,2026-01,Widget,Article,pwgsc-tpsgc\n';
      const seenRedirects: Array<string | undefined> = [];
      const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
        seenRedirects.push(init?.redirect);
        const url = String(input);
        if (url.includes('contracts.csv')) {
          return new Response(new Uint8Array(gzipSync(proactiveCsv)), { headers: { 'content-type': 'application/gzip' } });
        }
        if (url.includes('awardNotice')) return new Response(awards);
        if (url.includes('2026-2027-TenderNotice')) return new Response(annual);
        if (url.includes('2025-2026-TenderNotice')) return new Response(oldFiscal);
        if (url.includes('newTenderNotice')) return new Response(newCsv);
        if (url.includes('openTenderNotice')) return new Response(openCsv);
        return new Response(headerOnly);
      }) as typeof fetch;
      const stored = new Map<string, string>();
      let failReceiptWrite = false;
      let nextReceiptGate: { entered: () => void; resume: Promise<void> } | null = null;
      const receipts = {
        put: async (key: string, value: string) => {
          if (failReceiptWrite) throw new Error('injected freshness receipt write failure');
          const gate = nextReceiptGate;
          if (gate) {
            nextReceiptGate = null;
            gate.entered();
            await gate.resume;
          }
          stored.set(key, value);
        },
        get: async (key: string) => stored.get(key) ?? null,
      } as unknown as R2Bucket;
      const summary = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-06T11:00:00Z'),
      });
      expect(summary).toMatchObject({ state: 'fresh', generation: 1 });
      expect(seenRedirects.length).toBeGreaterThan(0);
      expect(new Set(seenRedirects)).toEqual(new Set(['manual']));
      expect(summary.counts).toMatchObject({ chains: 5, editions: 5, awards: 1, proactive: 2 });
      const receiptKey = String(summary.receiptKey);
      expect(stored.has(receiptKey)).toBe(true);
      const store = fixture.db as unknown as ProcurementDatabase;
      const initialPointer = await readProcurementMaterialization(store);
      const initialList = await listChains(store, { limit: 100 });
      if (!initialPointer) throw new Error('Refresh did not publish its initial complete generation.');
      const initialChains = await Promise.all(initialList.items.map(item => readChain(store, item.chainId)));
      const rekeyCandidate = initialChains.find(chain => chain?.chainId === 'pchain:sol-1');
      if (!rekeyCandidate?.editions[0]) throw new Error('Missing deterministic SOL-1 identity fixture.');
      const legacyChainId = 'pref:r1';
      const rekeyChange = (change: typeof rekeyCandidate.changes[number]) => ({
        ...change, changeId: legacyChainId + change.changeId.slice(rekeyCandidate.chainId.length),
      });
      const legacyCandidate = {
        ...rekeyCandidate,
        chainId: legacyChainId,
        solicitationNumber: null,
        changes: rekeyCandidate.changes.map(rekeyChange),
        latestChange: rekeyCandidate.latestChange ? rekeyChange(rekeyCandidate.latestChange) : null,
      };
      const legacyGenerationId = 'legacy-pref-generation';
      const legacyChains = initialChains.map(chain => chain?.chainId === rekeyCandidate.chainId ? legacyCandidate : chain)
        .filter((chain): chain is NonNullable<typeof chain> => chain !== null);
      for (const chain of legacyChains) await writeChain(store, chain, legacyGenerationId);
      const lastGood: ProcurementMaterializationPointer = {
        ...initialPointer,
        generation: initialPointer.generation + 1,
        generationId: legacyGenerationId,
        completedAt: '2026-12-06T11:00:01.000Z',
      };
      await writeProcurementMaterialization(store, lastGood, initialPointer.generationId);
      const priorList = await listChains(store, { limit: 100 });
      const priorChain = await readChain(store, legacyChainId);
      const priorPage = await readChainPage(store, legacyChainId);
      expect(priorList.items.map(item => item.chainId)).toContain(legacyChainId);
      expect(priorChain?.chainId).toBe(legacyChainId);
      expect(priorPage?.chain.chainId).toBe(legacyChainId);
      await expect(runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn,
        now: new Date('2026-12-07T11:00:00Z'),
        afterChainWritten(count) {
          if (count === 1) throw new Error('injected failure after first staged chain');
        },
      })).rejects.toThrow('injected failure after first staged chain');
      expect(await readProcurementMaterialization(store)).toEqual(lastGood);
      expect((await listChains(store)).total).toBe(lastGood.chainCount);
      expect(await readChain(store, legacyChainId)).toEqual(priorChain);
      expect(await readChainPage(store, legacyChainId)).toEqual(priorPage);
      for (const table of ['procurement_chains', 'procurement_chain_editions', 'procurement_chain_awards',
        'procurement_chain_proactive', 'procurement_chain_roles', 'procurement_chain_changes', 'procurement_sources']) {
        const rows = await store.prepare(`SELECT DISTINCT generation_id FROM ${table} ORDER BY generation_id`).all<{ generation_id: string }>();
        expect(rows.results.map(row => row.generation_id), table).toEqual([legacyGenerationId]);
      }
      const again = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-07T11:00:00Z'),
      });
      expect(again).toMatchObject({ generation: 3 });
      expect((await readProcurementMaterialization(store))?.generationId).toBeTruthy();
      const republished = await listChains(store, { limit: 100 });
      expect(republished.items.map(item => item.chainId)).toContain(legacyChainId);
      expect(republished.items.map(item => item.chainId)).not.toContain('pchain:sol-1');
      expect((await readChainPage(store, legacyChainId))?.chain.chainId).toBe(legacyChainId);

      // A proactive source failure retains the last-good rows and their
      // original receipt instead of wiping the chains.
      const failingFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        if (String(input).includes('contracts.csv')) throw new Error('proactive source unavailable');
        return fetchFn(input, init);
      }) as typeof fetch;
      const third = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn: failingFetch, now: new Date('2026-12-08T11:00:00Z'),
      });
      expect(third).toMatchObject({ state: 'fresh', generation: 4 });
      expect(third.counts).toMatchObject({ chains: 5, editions: 5, awards: 1, proactive: 2 });
      expect(third.sourceHealth).toMatchObject({
        proactive: { state: 'last-good', rows: 2, observedAt: '2026-12-07T11:00:00.000Z', error: 'proactive source unavailable' },
      });
      const lastGoodSources = (third.snapshot as { sources: Array<{ origin?: string }> }).sources.filter(source => source.origin === 'last-good');
      expect(lastGoodSources).toHaveLength(1);


      let releaseRunAReceipt!: () => void;
      let signalRunAReceipt!: () => void;
      const runAReceiptEntered = new Promise<void>(resolve => { signalRunAReceipt = resolve; });
      const runAReceiptResume = new Promise<void>(resolve => { releaseRunAReceipt = resolve; });
      nextReceiptGate = { entered: signalRunAReceipt, resume: runAReceiptResume };
      const runA = runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-08T11:00:00Z'),
      });
      await runAReceiptEntered;
      const pointerA = await readProcurementMaterialization(store);
      if (!pointerA) throw new Error('Concurrent run A did not publish its complete generation.');

      let releaseRunBPublish!: () => void;
      let signalRunBVerified!: () => void;
      let stagedGenerationId = '';
      const runBVerified = new Promise<void>(resolve => { signalRunBVerified = resolve; });
      const runBPublishResume = new Promise<void>(resolve => { releaseRunBPublish = resolve; });
      const runB = runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-09T11:00:00Z'),
        async afterCountsVerified(generationId) {
          stagedGenerationId = generationId;
          signalRunBVerified();
          await runBPublishResume;
        },
      });
      await runBVerified;
      const stagedBeforeAResume = await store.prepare(`SELECT COUNT(*) AS n FROM procurement_chains
        WHERE generation_id=?`).bind(stagedGenerationId).first<{ n: number }>();
      expect(Number(stagedBeforeAResume?.n)).toBe(5);
      releaseRunAReceipt();
      await expect(runA).resolves.toMatchObject({ generation: 5 });
      const stagedAfterAResume = await store.prepare(`SELECT COUNT(*) AS n FROM procurement_chains
        WHERE generation_id=?`).bind(stagedGenerationId).first<{ n: number }>();
      expect(Number(stagedAfterAResume?.n)).toBe(5);
      expect(await readProcurementMaterialization(store)).toEqual(pointerA);
      releaseRunBPublish();
      await expect(runB).resolves.toMatchObject({ generation: 6 });
      expect((await readProcurementMaterialization(store))?.generationId).toBe(stagedGenerationId);
      expect((await listChains(store)).total).toBe(pointerA.chainCount);

      const beforeReceiptFailure = await readProcurementMaterialization(store);
      if (!beforeReceiptFailure) throw new Error('Missing last-good pointer before receipt failure.');
      const beforeReceiptFailurePage = await readChainPage(store, legacyChainId);
      failReceiptWrite = true;
      await expect(runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-10T11:00:00Z'),
      })).rejects.toThrow('injected freshness receipt write failure');
      expect(await readProcurementMaterialization(store)).toEqual(beforeReceiptFailure);
      expect(await readChainPage(store, legacyChainId)).toEqual(beforeReceiptFailurePage);

      failReceiptWrite = false;
      const future = new Date(Date.now() + 2 * 60 * 60_000);
      const collectedRun = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-11T11:00:00Z'),
        clock: () => future,
      });
      expect(collectedRun).toMatchObject({ state: 'fresh' });
      const collected = await collectProcurementGarbage(store, { now: new Date(future.getTime() + 2 * 60 * 60_000) });
      expect(collected.deleted).toContain(beforeReceiptFailure.generationId);
      for (const table of ['procurement_chains', 'procurement_chain_editions', 'procurement_chain_awards',
        'procurement_chain_proactive', 'procurement_chain_roles', 'procurement_chain_changes', 'procurement_sources']) {
        const rows = await store.prepare(`SELECT DISTINCT generation_id FROM ${table}`).all<{ generation_id: string }>();
        expect(rows.results.map(row => row.generation_id), table).toEqual([collectedRun.generationId]);
      }
      expect(await readProcurementMaterialization(store)).toMatchObject({ generationId: collectedRun.generationId });
    } finally {
      fixture.close();
    }
  }, 60_000);
});
import { readLatestInventory } from '../services/procurement-refresh/r2-inventory';
import { createHash } from 'node:crypto';

function tarBytes(entries: Array<{ name: string; body: string }>): Buffer {
  const blocks: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.body);
    const header = Buffer.alloc(512);
    header.write(entry.name, 0, 100);
    header.write('0000644\0', 100, 8);
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 12);
    header.write('ustar\0', 257, 6);
    header.write('00', 263, 2);
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += i >= 148 && i < 156 ? 32 : (header[i] as number);
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    blocks.push(header, data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad > 0) blocks.push(Buffer.alloc(pad));
  }
  blocks.push(Buffer.alloc(1024));
  return Buffer.concat(blocks);
}

describe('R2 inventory reader', () => {
  it('resolves latest receipt -> manifest -> chunk -> archive/latest.json', async () => {
    const inventory = JSON.stringify({ records: [{ referenceNumber: 'R1', sourceUrl: 'https://example.test/t.csv' }] });
    const tar = tarBytes([{ name: 'archive/latest.json', body: inventory }, { name: 'archive/other.bin', body: 'ignored' }]);
    const chunkGz = gzipSync(tar);
    const chunkSha = createHash('sha256').update(chunkGz).digest('hex');
    const chunkKey = 'weekly/publication-canadabuys-tender-notices/chunks/' + chunkSha;
    const manifestKey = 'weekly/publication-canadabuys-tender-notices/manifests/' + 'a'.repeat(64) + '.json';
    const receiptKey = 'weekly/publication-canadabuys-tender-notices/runs/publication-canadabuys-tender-notices-1796481000000.json';
    const objects = new Map<string, Uint8Array>([
      [receiptKey, new TextEncoder().encode(JSON.stringify({ state: { key: manifestKey, sha256: 'a'.repeat(64) } }))],
      [manifestKey, new TextEncoder().encode(JSON.stringify({ chunks: [{ key: chunkKey, sha256: chunkSha, bytes: chunkGz.length }] }))],
      [chunkKey, new Uint8Array(chunkGz)],
    ]);
    const bucket = {
      list: async () => ({ objects: [...objects.keys()].filter(k => k.includes('/runs/')).map(key => ({ key })) }),
      get: async (key: string) => {
        const bytes = objects.get(key);
        if (!bytes) return null;
        return { body: new Response(bytes).body, text: async () => new TextDecoder().decode(bytes) };
      },
    } as unknown as R2Bucket;
    const out = await readLatestInventory(bucket);
    expect(out.records).toEqual([{ referenceNumber: 'R1', sourceUrl: 'https://example.test/t.csv' }]);
    expect(out.inventorySha256).toBe(createHash('sha256').update(inventory).digest('hex'));
    expect(out.chunkSha256).toBe(chunkSha);
  });
});


describe.runIf(process.env.CIVICSIGNAL_WORKERD_TESTS === '1')('hosted refresh R2 tender lane', () => {
  it('consumes new/open tenders from the publications inventory, never direct fetch', async () => {
    const fixture = testD1({ schema: PROCUREMENT_SCHEMA_SQL });
    try {
      const annual = HEADER + ',endUserEntitiesName-nomEntitesUtilisateurFinal-eng,endUserEntitiesName-nomEntitesUtilisateurFinal-fra\n'
        + tenderCsvRow('R1', 'SOL-1', 'Public Works and Government Services Canada', 'National Defence').join(',') + ',National Defence,\n';
      const oldFiscal = csvOf([tenderCsvRow('R3', 'SOL-3', 'Department of National Defence')]);
      const headerOnly = HEADER + '\n';
      const awardHeader = HEADER.replaceAll('tenderStatus-appelOffresStatut-eng', 'awardStatus-attributionStatut-eng')
        .replaceAll('tenderStatus-appelOffresStatut-fra', 'awardStatus-attributionStatut-fra')
        + ',contractNumber-numeroContrat,contractAwardDate-dateAttributionContrat,contractAmount-montantContrat,totalContractValue-valeurTotaleContrat,contractCurrency-contratMonnaie';
      const awardRow = [...tenderCsvRow('A1', 'SOL-9', 'Department of National Defence'), '', '', '', '', ''].slice(0, 18);
      awardRow[16] = 'C-9'; awardRow[17] = '2026-03-01';
      const awards = awardHeader + '\n' + awardRow.join(',') + '\n';
      const proactiveCsv = 'reference_number,procurement_id,vendor_name,contract_value,original_value,amendment_value,contract_date,reporting_period,description_en,description_fr,owner_org\n'
        + 'R1,SOL-1,Acme,100,100,,2026-01-03,2026-01,Widget,Article,dnd-mdn\n';
      const inventoryRecord = (ref: string, sol: string, issuing: string, sourceUrl: string) => ({
        referenceNumber: ref, amendmentNumber: '1', solicitationNumber: sol, titleEn: 'Title ' + sol, titleFr: 'Titre ' + sol,
        publishedAt: '2026-01-02', closingAt: '2026-02-01', amendedAt: null, statusEn: 'Open', statusFr: 'Ouvert',
        issuingOrganizationEn: issuing, issuingOrganizationFr: issuing, noticeTypeEn: 'Tender', noticeTypeFr: 'Appel',
        noticeUrlEn: 'https://example.test/a', noticeUrlFr: 'https://example.test/b', sourceUrl,
      });
      const inventoryJson = JSON.stringify({ records: [
        inventoryRecord('R5', 'SOL-5', 'Department of National Defence', 'https://canadabuys.canada.ca/opendata/pub/newTenderNotice-nouvelAvisAppelOffres.csv'),
        inventoryRecord('R6', 'SOL-9', 'Health Canada', 'https://canadabuys.canada.ca/opendata/pub/openTenderNotice-ouvertAvisAppelOffres.csv'),
      ] });
      const chunkGz = gzipSync(tarBytes([{ name: 'archive/latest.json', body: inventoryJson }]));
      const chunkSha = createHash('sha256').update(chunkGz).digest('hex');
      const chunkKey = 'weekly/publication-canadabuys-tender-notices/chunks/' + chunkSha;
      const manifestKey = 'weekly/publication-canadabuys-tender-notices/manifests/' + 'b'.repeat(64) + '.json';
      const receiptKey = 'weekly/publication-canadabuys-tender-notices/runs/publication-canadabuys-tender-notices-1796481000000.json';
      const objects = new Map<string, Uint8Array>([
        [receiptKey, new TextEncoder().encode(JSON.stringify({ state: { key: manifestKey, sha256: 'b'.repeat(64) } }))],
        [manifestKey, new TextEncoder().encode(JSON.stringify({ chunks: [{ key: chunkKey, sha256: chunkSha, bytes: chunkGz.length }] }))],
        [chunkKey, new Uint8Array(chunkGz)],
      ]);
      const stored = new Map<string, string>();
      const bucket = {
        list: async () => ({ objects: [...objects.keys()].filter(k => k.includes('/runs/')).map(key => ({ key })) }),
        get: async (key: string) => {
          const bytes = objects.get(key);
          if (!bytes) return null;
          return { body: new Response(bytes).body, text: async () => new TextDecoder().decode(bytes) };
        },
        put: async (key: string, value: string) => { stored.set(key, value); },
      } as unknown as R2Bucket;
      const fetchFn = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('newTenderNotice') || url.includes('openTenderNotice')) throw new Error('direct fetch must not run for live tenders');
        if (url.includes('contracts.csv')) return new Response(new Uint8Array(gzipSync(proactiveCsv)), { headers: { 'content-type': 'application/gzip' } });
        if (url.includes('awardNotice')) return new Response(awards);
        if (url.includes('2026-2027-TenderNotice')) return new Response(annual);
        if (url.includes('2025-2026-TenderNotice')) return new Response(oldFiscal);
        return new Response(headerOnly);
      }) as typeof fetch;
      const summary = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts: bucket, fetchFn, now: new Date('2026-12-06T11:00:00Z'),
      });
      expect(summary).toMatchObject({ state: 'fresh' });
      expect(summary.counts).toMatchObject({ chains: 4, editions: 4, awards: 1, proactive: 1 });
      const snap = (summary.snapshot as { sources: Array<{ origin?: string }> }).sources;
      expect(snap.filter(s => s.origin === 'r2-publications')).toHaveLength(2);
    } finally {
      fixture.close();
    }
  }, 60_000);
});
