import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { GazetteSupplementRecordSchema, gazetteSupplementIssueId, gazetteSupplementRecordId,
  isVerifiedGazetteSupplementRecord, type GazetteSupplementRecord } from '../../src/corpora/gazette-supplement';
import { normalizeForSearch } from '../../src/text';
import { readVerifiedGazetteLifecycle } from './gazette-lifecycle-archive';
import { initializeSourceFeed, recordSourceChanges } from './source-feed-store';

const edition = z.object({ registrationNumber: z.string(), registeredAt: z.iso.date(), title: z.string(), citationUrl: z.string() });
const reference = z.object({ issueDate: z.iso.date(), citationUrl: z.string() });
const supplement = z.object({ publishedAt: z.iso.date(), editions: z.object({ en: edition, fr: edition }),
  regularIssueReferences: z.object({ en: reference, fr: reference }), supplement: GazetteSupplementRecordSchema.pick({
    volume: true, parentIssueNumber: true, supplementNumber: true, pdfUrl: true,
  }),
});
const archive = z.object({ collection: z.literal('gazette-regulatory-lifecycle'), schemaVersion: z.literal(6),
  issueNumber: z.number().int().positive(), records: z.array(z.object({ publicationKind: z.string().optional() }).passthrough()),
});

export function validatedGazetteSupplements(path: string): GazetteSupplementRecord[] {
  const verified = archive.parse(readVerifiedGazetteLifecycle(path));
  const records = verified.records.filter((row) => row.publicationKind === 'supplement').map((row) => supplement.parse(row));
  if (!records.length) throw new Error('The verified Gazette issue archive contains no referenced supplements.');
  return records.flatMap((row) => (['en', 'fr'] as const).map((language) => {
    const item = row.editions[language];
    const key = { part: 'II' as const, language, issueDate: row.publishedAt, ...row.supplement };
    const value = GazetteSupplementRecordSchema.parse({ ...key, id: gazetteSupplementRecordId(key, item.registrationNumber),
      editionType: 'supplement', kind: 'instrument', title: item.title, citationUrl: item.citationUrl,
      registrationNumber: item.registrationNumber, registrationDate: item.registeredAt,
      regularIssueReferences: [{ ...row.regularIssueReferences[language], issueNumber: verified.issueNumber }],
    });
    if (!isVerifiedGazetteSupplementRecord(value)) throw new Error('Gazette supplement archive supplied conflicting source metadata.');
    return value;
  }));
}

function feedRecord(record: GazetteSupplementRecord, payload: string) {
  return { id: record.id, publicationDate: record.issueDate, citationUrl: record.citationUrl, label: record.title,
    searchText: normalizeForSearch([record.title, record.registrationNumber].join(' ')),
    fingerprint: createHash('sha256').update(payload).digest('hex') };
}

export function importVerifiedGazetteSupplements(sqlite: DatabaseSync, records: readonly GazetteSupplementRecord[]) {
  const find = sqlite.prepare('SELECT payload FROM gazette_supplement_records WHERE id=?');
  const put = sqlite.prepare('INSERT INTO gazette_supplement_records (id, language, issue_date, volume, supplement_number, payload, search_text) VALUES (?,?,?,?,?,?,?) ' +
    'ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, search_text=excluded.search_text');
  sqlite.exec('BEGIN IMMEDIATE');
  try {
    initializeSourceFeed(sqlite);
    const editions = records.map((record) => {
      const previous = find.get(record.id) as { payload: string } | undefined;
      const stored = previous && GazetteSupplementRecordSchema.parse(JSON.parse(previous.payload));
      if (stored && !isVerifiedGazetteSupplementRecord(stored)) throw new Error('Stored Gazette supplement failed source validation.');
      const references = new Map((stored?.regularIssueReferences ?? []).map((ref) => [ref.citationUrl, ref]));
      for (const ref of record.regularIssueReferences) references.set(ref.citationUrl, ref);
      const value = { ...record, regularIssueReferences: [...references.values()].sort((a, b) => a.issueDate.localeCompare(b.issueDate)) };
      const payload = JSON.stringify(value);
      const current = feedRecord(value, payload);
      const changed = previous?.payload !== payload;
      if (changed) put.run(value.id, value.language, value.issueDate, value.volume, value.supplementNumber, payload, current.searchText);
      recordSourceChanges(sqlite, { source: 'gazette', part: 'II', language: value.language,
        editionId: gazetteSupplementIssueId(value), publicationDate: value.issueDate },
      stored && previous ? [feedRecord(stored, previous.payload)] : [], [current]);
      return { id: value.id, status: changed ? 'imported' : 'unchanged' };
    });
    sqlite.exec('COMMIT');
    return editions;
  } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
}
