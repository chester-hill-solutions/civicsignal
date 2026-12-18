import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { testD1 } from './helpers/d1';
import { materializeParliament, materializeParliamentD1 } from '../scripts/materialize-parliament';

const records = ['en', 'fr'].map(language => ({ key: 's-2', language, title: 'Title', summary: 'Status',
  details: { kind: 'bill', legisInfoId: 22, status: 'Status' },
  date: null, url: 'https://www.parl.ca/legisinfo/' + language + '/bill/45-1/s-2' }));
const inventory = { collection: 'bills', session: '45-1', observedAt: '2026-11-23T14:00:00Z', records };

describe('parliamentary catalogue publication', () => {
  it('validates bilingual identities, advances the cutoff and rolls back a failed replacement', () => {
    const fixture = testD1({ schema: '' });
    try {
      const publish = (input: unknown) => materializeParliament(fixture.sqlite, input);
      const first = publish(inventory);
      expect(first).toMatchObject({ recordsPerLanguage: 1, changed: true });
      const second = publish({ ...inventory, observedAt: '2026-11-23T15:00:00Z', records: [...records].reverse() });
      expect(second).toMatchObject({ changed: false, revision: first.revision });
      expect(() => publish(inventory)).toThrow(/newer/);
      expect(() => publish({ ...inventory, records: records.slice(0, 1) })).toThrow(/counterpart/);
      expect(() => publish({ ...inventory, records: [...records, records[0]] })).toThrow(/Duplicate/);
      expect(() => publish({ ...inventory, records: records.map(r => ({ ...r, url: 'https://example.org/bill' })) })).toThrow(/citation/);
      fixture.sqlite.exec("CREATE TRIGGER reject_test BEFORE INSERT ON parliament_editions BEGIN SELECT RAISE(ABORT,'failed replacement'); END;");
      expect(() => publish({ ...inventory, observedAt: '2026-11-23T16:00:00Z', records: records.map(r => ({ ...r, title: 'Revised' })) })).toThrow(/failed replacement/);
      expect(fixture.sqlite.prepare('SELECT revision FROM parliament_catalogues').get()?.revision).toBe(first.revision);
      expect(fixture.sqlite.prepare('SELECT COUNT(*) AS n FROM parliament_editions').get()?.n).toBe(2);
    } finally { fixture.close(); }
  });

  it('replaces corrected Journal passages atomically and removes superseded rows', () => {
    const fixture = testD1({ schema: '' });
    const url = 'https://sencanada.ca/en/content/sen/chamber/451/journals/001jr_2025-05-27-e';
    const journal = (texts: string[], observedAt: string) => ({
      collection: 'senate-journals', session: '45-1', observedAt,
      records: ['en', 'fr'].map(language => ({ key: '1', language, title: 'Journal', url, date: '2025-05-27', summary: '',
        details: { kind: 'senate-journal', status: 'published', passages: texts.map(text => ({ text, url, links: [] })) } })),
    });
    const count = () => fixture.sqlite.prepare('SELECT count(*) AS n FROM parliament_entries').get()?.n;
    try {
      materializeParliament(fixture.sqlite, journal(['First', 'Second'], '2026-11-23T01:00:00Z'));
      expect(count()).toBe(4);
      const corrected = journal(['Correction'], '2026-11-23T02:00:00Z');
      const receipt = materializeParliament(fixture.sqlite, corrected);
      expect(count()).toBe(2);
      expect(materializeParliament(fixture.sqlite, corrected)).toMatchObject({ changed: false, revision: receipt.revision });
      fixture.sqlite.exec("CREATE TRIGGER reject_entry BEFORE INSERT ON parliament_entries BEGIN SELECT RAISE(ABORT,'entry rejected'); END;");
      expect(() => materializeParliament(fixture.sqlite, journal(['Later'], '2026-11-23T03:00:00Z'))).toThrow('entry rejected');
      expect(count()).toBe(2);
      expect(fixture.sqlite.prepare('SELECT payload FROM parliament_entries LIMIT 1').get()?.payload).toContain('Correction');
      expect(fixture.sqlite.prepare('SELECT revision FROM parliament_catalogues').get()?.revision).toBe(receipt.revision);
    } finally { fixture.close(); }
  });

  it('requires a complete Journal comparison before removing a supplemental Senate vote', () => {
    const fixture = testD1({ schema: '' });
    const observedAt = '2026-11-23T05:00:00Z';
    const edition = (key: string, language: string) => ({
      key, language, title: 'Amendment', summary: '', date: '2025-06-26', url: 'https://sencanada.ca/' + language,
      details: { kind: 'senate-roll-call', members: [{ name: 'Example', position: 'yea', paired: false,
        memberId: null, province: null, affiliation: null, constituency: null, url: null }],
        ...(key.startsWith('j') ? { journalIssue: '16', journalVoteOrdinal: 3 } : {}) },
    });
    const base = { collection: 'senate-roll-calls', session: '45-1', observedAt, records: ['en', 'fr'].map(lang => edition('1', lang)) };
    try {
      materializeParliament(fixture.sqlite, { ...base, records: [...base.records, ...['en','fr'].map(lang => edition('j16-3', lang))],
        journalReconciliation: { observedAt, journalOnlyRecordsPerLanguage: 1 } });
      const refresh = { ...base, observedAt: '2026-11-23T06:00:00Z' };
      expect(() => materializeParliament(fixture.sqlite, refresh)).toThrow(/reconciliation/);
      expect(() => materializeParliament(fixture.sqlite, { ...refresh, journalReconciliation: { observedAt, journalOnlyRecordsPerLanguage: 1 } }))
        .toThrow(/receipt/);
      expect(materializeParliament(fixture.sqlite, { ...refresh, journalReconciliation: { observedAt: refresh.observedAt, journalOnlyRecordsPerLanguage: 0 } }))
        .toMatchObject({ changed: true, recordsPerLanguage: 1 });
    } finally { fixture.close(); }
  });
});

function d1Transport(sqlite: ReturnType<typeof testD1>['sqlite']) {
  const batches: string[] = [];
  return {
    batches,
    transport: {
      query: async (sql: string) => sqlite.prepare(sql).all() as Record<string, unknown>[],
      batch: async (sql: string) => { batches.push(sql); sqlite.exec(sql); },
    },
  };
}

describe('remote parliamentary catalogue materialization', () => {
  const schema = [
    readFileSync('preview/parliament/migrations/0001_catalogues.sql', 'utf8'),
    readFileSync('preview/parliament/migrations/0002_chamber_records.sql', 'utf8'),
  ].join('\n');

  it('requires migrated tables and replays an inventory through a D1 transport', async () => {
    const empty = testD1({ schema: '' });
    try {
      const { transport, batches } = d1Transport(empty.sqlite);
      await expect(materializeParliamentD1(transport, inventory)).rejects.toThrow(/preview\/parliament\/migrations/);
      expect(batches).toEqual([]);
    } finally { empty.close(); }

    const fixture = testD1({ schema });
    try {
      const { transport, batches } = d1Transport(fixture.sqlite);
      const dry = await materializeParliamentD1(transport, inventory, { chunkBytes: 1_000, dryRun: true });
      expect(dry).toMatchObject({ mode: 'remote', dryRun: true, changed: true, recordsPerLanguage: 1 });
      expect(batches).toEqual([]);
      expect(fixture.sqlite.prepare('SELECT count(*) AS n FROM parliament_editions').get()?.n).toBe(0);

      const first = await materializeParliamentD1(transport, inventory, { chunkBytes: 1_000 });
      expect(first).toMatchObject({ mode: 'remote', dryRun: false, changed: true, recordsPerLanguage: 1 });
      expect(batches.length).toBeGreaterThan(1);
      expect(fixture.sqlite.prepare('SELECT count(*) AS n FROM parliament_editions').get()?.n).toBe(2);
      expect(fixture.sqlite.prepare('SELECT count(*) AS n FROM parliament_catalogues').get()?.n).toBe(1);

      const replay = await materializeParliamentD1(transport,
        { ...inventory, observedAt: '2026-11-23T15:00:00Z', records: [...records].reverse() }, { chunkBytes: 1_000 });
      expect(replay).toMatchObject({ changed: false, revision: first.revision });
      await expect(materializeParliamentD1(transport, inventory, { chunkBytes: 1_000 })).rejects.toThrow(/newer/);
    } finally { fixture.close(); }
  });

  it('writes and verifies child rows for a Journal inventory', async () => {
    const fixture = testD1({ schema });
    const url = 'https://sencanada.ca/en/content/sen/chamber/451/journals/001jr_2025-05-27-e';
    const journal = {
      collection: 'senate-journals', session: '45-1', observedAt: '2026-11-23T01:00:00Z',
      records: ['en', 'fr'].map(language => ({ key: '1', language, title: 'Journal', url, date: '2025-05-27', summary: '',
        details: { kind: 'senate-journal', status: 'published', passages: [{ text: 'Motion', url, links: [] }] } })),
    };
    try {
      const { transport } = d1Transport(fixture.sqlite);
      const receipt = await materializeParliamentD1(transport, journal, { chunkBytes: 1_000 });
      expect(receipt).toMatchObject({ collection: 'senate-journals', recordsPerLanguage: 1, changed: true });
      expect(fixture.sqlite.prepare('SELECT count(*) AS n FROM parliament_entries').get()?.n).toBe(2);
    } finally { fixture.close(); }
  });
});
