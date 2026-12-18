import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

import { ParliamentInventory, keyPattern, type ParliamentCollection } from '../src/corpora/parliament-catalogue';
import { normalizeForSearch } from '../src/text';

type SqlValue = string | number | null;
interface LocalCatalogueDatabase {
  exec(query: string): unknown;
  prepare(query: string): {
    get(...values: SqlValue[]): unknown;
    run(...values: SqlValue[]): unknown;
  };
}

const DEFAULT_DATABASE_ID = '8056b1a0-f858-4f89-a332-91f7f350eb7b';
const DEFAULT_ACCOUNT_ID = 'ad5ec479b9a421faa2ed06c3d1c2b23a';
const DEFAULT_CHUNK_BYTES = 90_000;

const migration = new URL('../preview/parliament/migrations/0001_catalogues.sql', import.meta.url);
const entryMigration = new URL('../preview/parliament/migrations/0002_chamber_records.sql', import.meta.url);
const senate = ['sencanada.ca', 'www.sencanada.ca'];
const house = ['www.ourcommons.ca', 'www.noscommunes.ca'];
const officialHosts: Record<ParliamentCollection, readonly string[]> = {
  'senate-votes': senate, 'senate-journals': senate, 'senate-roll-calls': senate,
  bills: ['www.parl.ca', 'parl.ca'],
  'house-votes': house, 'house-journals': house, 'house-roll-calls': house,
};

const expectedKind = { bills: 'bill', 'house-votes': 'house-vote', 'senate-votes': 'senate-vote',
  'house-journals': 'house-journal', 'senate-journals': 'senate-journal',
  'house-roll-calls': 'house-roll-call', 'senate-roll-calls': 'senate-roll-call' } as const;

type InventoryRecord = ReturnType<typeof ParliamentInventory.parse>['records'][number];
type InventoryPacket = ReturnType<typeof ParliamentInventory.parse>;
type EntryInsert = { language: string; key: string; ordinal: number; payload: string;
  searchText: string; memberId: string | null; position: string | null };

function officialCitation(collection: ParliamentCollection, citation: string) {
  const url = new URL(citation);
  return officialHosts[collection].includes(url.host) && !url.username && !url.password;
}

function validateSenateOrigin(key: string, issue?: string, ordinal?: number) {
  if (key.startsWith('j') || issue !== undefined || ordinal !== undefined) {
    if (!issue || !ordinal || key !== 'j' + issue + '-' + ordinal) throw new Error('Invalid Journal roll-call reference.');
  }
}

function validateChildren(record: InventoryRecord, collection: ParliamentCollection) {
  const details = record.details;
  if ('passages' in details) {
    if ((details.status === 'published') !== (details.passages.length > 0)) throw new Error('Inconsistent Journal availability.');
    for (const passage of details.passages) {
      if (!officialCitation(collection, passage.url)) throw new Error('Invalid Journal citation.');
    }
  }
  if ('members' in details) {
    if (details.kind === 'senate-roll-call') validateSenateOrigin(record.key, details.journalIssue, details.journalVoteOrdinal);
    const ids = new Set<string>();
    for (const member of details.members) {
      if (member.url && !officialCitation(collection, member.url)) throw new Error('Invalid parliamentary member citation.');
      if (member.memberId && ids.has(member.memberId)) throw new Error('Duplicate member in a division.');
      if (member.memberId) ids.add(member.memberId);
      if ((member.position === 'paired' && !member.paired) || (details.kind === 'senate-roll-call' && member.paired)) {
        throw new Error('Inconsistent member pairing flag.');
      }
      if (member.position === (details.kind === 'house-roll-call' ? 'abstention' : 'paired')) throw new Error('Unexpected position for chamber.');
    }
  }
}

function readInventory(input: unknown) {
  const packet = ParliamentInventory.parse(input);
  const languages = new Map<string, Set<string>>();
  for (const record of packet.records) {
    if (record.details.kind !== expectedKind[packet.collection]) {
      throw new Error('Edition belongs to a different parliamentary collection.');
    }
    if (!officialCitation(packet.collection, record.url) || !keyPattern(packet.collection).test(record.key)) throw new Error('Unexpected parliamentary identifier or citation.');
    validateChildren(record, packet.collection);
    const editions = languages.get(record.key) ?? new Set<string>();
    if (editions.has(record.language)) throw new Error('Duplicate parliamentary edition.');
    editions.add(record.language);
    languages.set(record.key, editions);
  }
  if ([...languages.values()].some(editions => editions.size !== 2)) throw new Error('Missing bilingual counterpart.');
  packet.records.sort((a, b) => a.key.localeCompare(b.key, 'en') || a.language.localeCompare(b.language, 'en'));
  const hash = createHash('sha256').update('[');
  packet.records.forEach((record, index) => { if (index) hash.update(','); hash.update(JSON.stringify(record)); });
  return { packet, revision: hash.update(']').digest('hex'),
    observedAt: new Date(packet.observedAt).toISOString(), recordsPerLanguage: languages.size };
}

/** Split an edition into the stored metadata and its ordered child rows. */
function storedRecord(record: InventoryRecord) {
  const details = record.details;
  const entries: EntryInsert[] = [];
  if ('passages' in details) {
    details.passages.forEach((passage, index) => entries.push({
      language: record.language, key: record.key, ordinal: index + 1, payload: JSON.stringify(passage),
      searchText: normalizeForSearch(passage.text), memberId: null, position: null,
    }));
    return { details: { kind: details.kind, status: details.status, passageCount: details.passages.length }, entries };
  }
  if ('members' in details) {
    details.members.forEach((member, index) => entries.push({
      language: record.language, key: record.key, ordinal: index + 1, payload: JSON.stringify(member),
      searchText: normalizeForSearch([member.name, member.affiliation, member.constituency, member.province].filter(Boolean).join(' ')),
      memberId: member.memberId, position: member.position,
    }));
    const { members, ...metadata } = details;
    if (metadata.kind === 'senate-roll-call' && metadata.journalIssue) {
      const tally = { yeas: 0, nays: 0, abstentions: 0 };
      for (const member of members) {
        if (member.position === 'yea') tally.yeas++;
        else if (member.position === 'nay') tally.nays++;
        else if (member.position === 'abstention') tally.abstentions++;
      }
      return { details: { ...metadata, memberCount: members.length, tally }, entries };
    }
    return { details: { ...metadata, memberCount: members.length }, entries };
  }
  return { details, entries };
}

function checkSenateReplacement(packet: InventoryPacket, hasJournalRows: boolean) {
  if (packet.collection !== 'senate-roll-calls') return;
  const receipt = packet.journalReconciliation;
  if (receipt) {
    const additional = packet.records.filter(row => row.language === 'en' && row.key.startsWith('j')).length;
    if (receipt.journalOnlyRecordsPerLanguage !== additional || Date.parse(receipt.observedAt) > Date.parse(packet.observedAt)) {
      throw new Error('Inconsistent Senate Journal reconciliation receipt.');
    }
  } else if (hasJournalRows) {
    throw new Error('A Senate Journal reconciliation is required to replace this supplemented inventory.');
  }
}

/** Publish each complete bilingual collection in one transaction. Replaying the same input is safe. */
export function materializeParliament(db: LocalCatalogueDatabase, input: unknown) {
  const { packet, revision, observedAt, recordsPerLanguage } = readInventory(input);
  const { collection, session } = packet;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(readFileSync(migration, 'utf8'));
    db.exec(readFileSync(entryMigration, 'utf8'));
    const previous = db.prepare('SELECT observed_at, revision FROM parliament_catalogues WHERE collection=? AND session=?')
      .get(collection, session) as { revision: string; observed_at: string } | null | undefined;
    if (previous && (String(previous.observed_at) > observedAt ||
        (previous.observed_at === observedAt && previous.revision !== revision))) {
      throw new Error('A newer or conflicting parliamentary observation already exists.');
    }
    const changed = previous?.revision !== revision;
    if (changed) {
      const hasJournalRows = packet.collection === 'senate-roll-calls' && Boolean(db.prepare(
        "SELECT 1 FROM parliament_editions WHERE collection=? AND session=? AND key GLOB 'j*' LIMIT 1")
        .get(packet.collection, packet.session));
      checkSenateReplacement(packet, hasJournalRows);
      db.prepare('DELETE FROM parliament_editions WHERE collection=? AND session=?').run(collection, session);
      db.prepare('DELETE FROM parliament_entries WHERE collection=? AND session=?').run(collection, session);
      const entry = db.prepare(`INSERT INTO parliament_entries
        (collection, session, language, key, ordinal, payload, search_text, member_id, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const put = db.prepare(`INSERT INTO parliament_editions
        (collection, session, key, language, title, summary, date, url, search_text, details_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const record of packet.records) {
        const stored = storedRecord(record);
        for (const row of stored.entries) entry.run(collection, session, row.language, row.key, row.ordinal,
          row.payload, row.searchText, row.memberId, row.position);
        put.run(collection, session, record.key, record.language, record.title, record.summary, record.date, record.url,
          normalizeForSearch([record.key, record.title, record.summary].join(' ')), JSON.stringify(stored.details));
      }
    }
    db.prepare(`INSERT INTO parliament_catalogues (collection,session,observed_at,revision,records_per_language)
      VALUES (?,?,?,?,?) ON CONFLICT(collection,session) DO UPDATE SET observed_at=excluded.observed_at,
      revision=excluded.revision, records_per_language=excluded.records_per_language`)
      .run(collection, session, observedAt, revision, recordsPerLanguage);
    db.exec('COMMIT');
    return { collection, session, observedAt, revision, recordsPerLanguage, changed };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

export interface ParliamentD1Transport {
  query(sql: string): Promise<Record<string, unknown>[]>;
  batch(sql: string): Promise<void>;
}

function sqlLiteral(value: SqlValue) {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Invalid parliamentary SQL number.');
    return String(value);
  }
  if (value.includes('\0')) throw new Error('Invalid parliamentary SQL text.');
  return "'" + value.replaceAll("'", "''") + "'";
}

function insertEdition(collection: ParliamentCollection, session: string, record: InventoryRecord, detailsJson: string) {
  const values: SqlValue[] = [collection, session, record.key, record.language, record.title, record.summary,
    record.date, record.url, normalizeForSearch([record.key, record.title, record.summary].join(' ')), detailsJson];
  return `INSERT INTO parliament_editions
    (collection, session, key, language, title, summary, date, url, search_text, details_json) VALUES (${values.map(sqlLiteral).join(', ')})`;
}

function insertEntry(collection: ParliamentCollection, session: string, row: EntryInsert) {
  const values: SqlValue[] = [collection, session, row.language, row.key, row.ordinal, row.payload,
    row.searchText, row.memberId, row.position];
  return `INSERT INTO parliament_entries
    (collection, session, language, key, ordinal, payload, search_text, member_id, position) VALUES (${values.map(sqlLiteral).join(', ')})`;
}

function batchStatements(statements: string[], maxBytes: number) {
  const batches: string[] = [];
  let current: string[] = [];
  let bytes = 0;
  for (const statement of statements) {
    const line = statement.endsWith(';') ? statement : statement + ';';
    const size = new TextEncoder().encode(line).length + 1;
    if (size > maxBytes) throw new Error('A parliamentary row exceeds the configured D1 batch size.');
    if (current.length && bytes + size > maxBytes) {
      batches.push(current.join('\n'));
      current = [];
      bytes = 0;
    }
    current.push(line);
    bytes += size;
  }
  if (current.length) batches.push(current.join('\n'));
  return batches;
}

async function requireParliamentTables(transport: ParliamentD1Transport) {
  const tables = await transport.query("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('parliament_catalogues','parliament_editions','parliament_entries')");
  const present = new Set(tables.map(row => String(row['name'])));
  if (!['parliament_catalogues', 'parliament_editions', 'parliament_entries'].every(table => present.has(table))) {
    throw new Error('Parliamentary tables are not present in D1. Apply preview/parliament/migrations first.');
  }
}

async function previousObservation(transport: ParliamentD1Transport, collection: ParliamentCollection, session: string) {
  const rows = await transport.query(`SELECT observed_at, revision FROM parliament_catalogues
    WHERE collection=${sqlLiteral(collection)} AND session=${sqlLiteral(session)}`);
  return rows[0] as { observed_at?: unknown; revision?: unknown } | undefined;
}

function cataloguePointerSql(collection: ParliamentCollection, session: string, observedAt: string,
  revision: string, recordsPerLanguage: number) {
  return `INSERT INTO parliament_catalogues (collection,session,observed_at,revision,records_per_language)
    VALUES (${[collection, session, observedAt, revision, recordsPerLanguage].map(sqlLiteral).join(', ')})
    ON CONFLICT(collection,session) DO UPDATE SET observed_at=excluded.observed_at,
    revision=excluded.revision, records_per_language=excluded.records_per_language`;
}

function collectionStatements(packet: InventoryPacket, revision: string, observedAt: string,
  recordsPerLanguage: number, changed: boolean) {
  const { collection, session } = packet;
  const statements: string[] = [];
  let entryCount = 0;
  if (!changed) {
    for (const record of packet.records) entryCount += storedRecord(record).entries.length;
  } else {
    statements.push(`DELETE FROM parliament_entries WHERE collection=${sqlLiteral(collection)} AND session=${sqlLiteral(session)}`);
    statements.push(`DELETE FROM parliament_editions WHERE collection=${sqlLiteral(collection)} AND session=${sqlLiteral(session)}`);
    for (const record of packet.records) {
      const stored = storedRecord(record);
      for (const row of stored.entries) {
        statements.push(insertEntry(collection, session, row));
        entryCount += 1;
      }
      statements.push(insertEdition(collection, session, record, JSON.stringify(stored.details)));
    }
  }
  statements.push(cataloguePointerSql(collection, session, observedAt, revision, recordsPerLanguage));
  return { statements, entryCount };
}

async function verifyRemoteCollection(transport: ParliamentD1Transport, expected: {
  collection: ParliamentCollection; session: string; observedAt: string; revision: string;
  recordsPerLanguage: number; entryCount: number;
}) {
  const { collection, session, observedAt, revision, recordsPerLanguage, entryCount } = expected;
  const scope = `collection=${sqlLiteral(collection)} AND session=${sqlLiteral(session)}`;
  const counts = new Map((await transport.query(`SELECT language, count(*) AS n FROM parliament_editions
    WHERE ${scope} GROUP BY language`)).map(row => [String(row['language']), Number(row['n'])]));
  if (counts.size !== 2 || counts.get('en') !== recordsPerLanguage || counts.get('fr') !== recordsPerLanguage) {
    throw new Error('D1 parliamentary edition counts differ from the materialized inventory.');
  }
  const storedEntries = await transport.query(`SELECT count(*) AS n FROM parliament_entries WHERE ${scope}`);
  if (Number(storedEntries[0]?.['n']) !== entryCount) throw new Error('D1 parliamentary entry counts differ from the materialized inventory.');
  const metadata = (await transport.query(`SELECT observed_at, revision, records_per_language FROM parliament_catalogues
    WHERE ${scope} LIMIT 1`))[0];
  if (!metadata || String(metadata['observed_at']) !== observedAt || String(metadata['revision']) !== revision
    || Number(metadata['records_per_language']) !== recordsPerLanguage) {
    throw new Error('D1 parliamentary catalogue pointer differs from the materialized inventory.');
  }
}

/**
 * Publish one complete bilingual collection to a migrated D1 database through
 * the cf CLI transport. The local materializer remains the transaction gate;
 * this path checks the schema, refuses stale/conflicting observations, writes
 * the catalogue pointer last and verifies the stored counts after replay.
 */
export async function materializeParliamentD1(transport: ParliamentD1Transport, input: unknown,
  options: { chunkBytes?: number; dryRun?: boolean } = {}) {
  const chunkBytes = options.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1_000) throw new Error('chunkBytes must be an integer of at least 1000 bytes.');
  const { packet, revision, observedAt, recordsPerLanguage } = readInventory(input);
  const { collection, session } = packet;
  await requireParliamentTables(transport);
  const previous = await previousObservation(transport, collection, session);
  if (previous && (String(previous.observed_at) > observedAt ||
      (String(previous.observed_at) === observedAt && String(previous.revision) !== revision))) {
    throw new Error('A newer or conflicting parliamentary observation already exists.');
  }
  const changed = previous?.revision !== revision;
  if (changed && packet.collection === 'senate-roll-calls') {
    const existing = await transport.query(`SELECT 1 AS present FROM parliament_editions
      WHERE collection=${sqlLiteral(collection)} AND session=${sqlLiteral(session)} AND key GLOB 'j*' LIMIT 1`);
    checkSenateReplacement(packet, existing.length > 0);
  }
  const { statements, entryCount } = collectionStatements(packet, revision, observedAt, recordsPerLanguage, changed);
  const batches = batchStatements(statements, chunkBytes);
  if (!options.dryRun) {
    for (const batch of batches) await transport.batch(batch);
    await verifyRemoteCollection(transport, { collection, session, observedAt, revision, recordsPerLanguage, entryCount });
  }
  return { collection, session, observedAt, revision, recordsPerLanguage, changed,
    mode: 'remote' as const, dryRun: Boolean(options.dryRun), batches: batches.length };
}

function parseCfOutput(stdout: string) {
  const output = stdout.trim();
  if (!output.startsWith('[')) throw new Error('cf returned no JSON: ' + output.slice(0, 500));
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) throw new Error('cf returned a non-array result.');
  for (const item of parsed) {
    if (!item || typeof item !== 'object' || (item as { success?: boolean }).success !== true) {
      throw new Error('D1 refused a statement: ' + JSON.stringify(item).slice(0, 1000));
    }
  }
  return parsed as { results?: Record<string, unknown>[] }[];
}

function cfTransport(databaseId: string, accountId: string): ParliamentD1Transport {
  const run = (args: string[]) => {
    const result = spawnSync('cf', ['-q', 'd1', 'query', databaseId, ...args], {
      env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error('cf failed: ' + ((result.stderr || result.stdout) ?? '').slice(0, 1000));
    return parseCfOutput(result.stdout ?? '');
  };
  return {
    async query(sql) {
      const results = run(['--sql', sql])[0]?.results;
      if (!Array.isArray(results)) throw new Error('cf d1 query returned no results.');
      return results;
    },
    async batch(sql) {
      const directory = mkdtempSync(join(tmpdir(), 'parliament-materialize-'));
      const file = join(directory, 'batch.json');
      try {
        writeFileSync(file, JSON.stringify([{ sql }]));
        run(['--batch', '@' + file]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}

type CliArgs = { mode: 'remote'; inputs: string[]; databaseId: string; accountId: string;
  chunkBytes: number; dryRun: boolean } | { mode: 'local'; database: string; inputs: string[] };

function parseCli(argv: string[]): CliArgs {
  let remote = false;
  let dryRun = false;
  let custom = false;
  let databaseId = DEFAULT_DATABASE_ID;
  let accountId = DEFAULT_ACCOUNT_ID;
  let chunkBytes = DEFAULT_CHUNK_BYTES;
  const positional: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    const next = () => {
      const value = argv[++index];
      if (!value) throw new Error(arg + ' needs a value.');
      return value;
    };
    if (arg === '--remote') remote = true;
    else if (arg === '--dry-run') { dryRun = true; custom = true; }
    else if (arg === '--database-id') { databaseId = next(); custom = true; }
    else if (arg === '--account-id') { accountId = next(); custom = true; }
    else if (arg === '--chunk-bytes') { chunkBytes = Number(next()); custom = true; }
    else if (arg.startsWith('--')) throw new Error('Unknown option: ' + arg);
    else positional.push(arg);
  }
  if (remote) {
    if (!positional.length) throw new Error('Usage: bun scripts/materialize-parliament.ts --remote [--database-id ID] [--account-id ID] [--chunk-bytes N] [--dry-run] INVENTORY.json [...]');
    return { mode: 'remote', inputs: positional, databaseId, accountId, chunkBytes, dryRun };
  }
  if (custom) throw new Error('Remote options require --remote.');
  const [database, ...inputs] = positional;
  if (!database || !inputs.length) throw new Error('Usage: bun scripts/materialize-parliament.ts LOCAL.sqlite INVENTORY.json [...]');
  return { mode: 'local', database, inputs };
}

async function main() {
  const args = parseCli(process.argv.slice(2));
  if (args.mode === 'remote') {
    const transport = cfTransport(args.databaseId, args.accountId);
    for (const path of args.inputs) {
      console.log(JSON.stringify(await materializeParliamentD1(transport, JSON.parse(readFileSync(path, 'utf8')),
        { chunkBytes: args.chunkBytes, dryRun: args.dryRun })));
    }
    return;
  }
  mkdirSync(dirname(args.database), { recursive: true });
  const { Database } = createRequire(import.meta.url)('bun:sqlite') as {
    Database: new (path: string, options: { create: boolean }) => LocalCatalogueDatabase & { close(): void };
  };
  const db = new Database(args.database, { create: true });
  try {
    for (const path of args.inputs) console.log(JSON.stringify(materializeParliament(db, JSON.parse(readFileSync(path, 'utf8')))));
  } finally { db.close(); }
}

if (import.meta.main) await main();
