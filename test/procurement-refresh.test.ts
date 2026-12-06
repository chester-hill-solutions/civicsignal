import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Sha256 } from '../services/procurement-refresh/sha256';
import {
  assertIdentity, csvRows, endUsersOf, keepProactive, keepTender, mapProactiveRow, mapTenderRow,
  validateTime,
} from '../services/procurement-refresh/consolidate';
import { runRefresh } from '../services/procurement-refresh/worker';
import { PROCUREMENT_SCHEMA_SQL } from '../src/procurement/store';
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
    const base = tenderRow({});
    expect(keepTender(base, { en: [], fr: [] }, new Set())).toBe(true);
    const pspc = tenderRow({ 'contractingEntityName-nomEntitContractante-eng': 'Public Works and Government Services Canada' });
    expect(keepTender(pspc, { en: [], fr: [] }, new Set())).toBe(false);
    expect(keepTender(pspc, { en: ['National Defence'], fr: [] }, new Set())).toBe(true);
    expect(keepTender(pspc, { en: [], fr: [] }, new Set(['SOL-1']))).toBe(true);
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
        + tenderCsvRow('R2', 'SOL-2', 'Health Canada').join(',') + ',\n';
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
        + 'R1,SOL-OTHER,Acme,100,100,,2026-01-03,2026-01,Widget,Article,dnd-mdn\n';
      const fetchFn = (async (input: string | URL | Request) => {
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
      const receipts = {
        put: async (key: string, value: string) => { stored.set(key, value); },
        get: async (key: string) => stored.get(key) ?? null,
      } as unknown as R2Bucket;
      const summary = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-06T11:00:00Z'),
      });
      expect(summary).toMatchObject({ state: 'fresh', generation: 1 });
      expect(summary.counts).toMatchObject({ chains: 4, editions: 4, awards: 1, proactive: 1 });
      const receiptKey = String(summary.receiptKey);
      expect(stored.has(receiptKey)).toBe(true);
      const again = await runRefresh({
        db: fixture.db as unknown as D1Database, receipts, fetchFn, now: new Date('2026-12-07T11:00:00Z'),
      });
      expect(again).toMatchObject({ generation: 2 });
    } finally {
      fixture.close();
    }
  }, 60_000);
});