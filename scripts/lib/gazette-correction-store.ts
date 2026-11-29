import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { GazetteCorrectionSchema, gazetteIssueKey, isVerifiedGazetteCorrection, type GazetteCorrection } from '../../src/corpora/gazette-correction';
import { gazetteIssueId, gazetteRecordId } from '../../src/corpora/gazette';
import { normalizeForSearch } from '../../src/text';
import { readVerifiedGazetteLifecycle } from './gazette-lifecycle-archive';
import { initializeSourceFeed, recordSourceChanges } from './source-feed-store';

const edition = z.object({ citationUrl: z.string(), title: z.string() });
const lifecycle = z.object({
  collection: z.literal('gazette-regulatory-lifecycle'),
  issueDate: z.iso.date(), volume: z.number().int().positive(), issueNumber: z.number().int().positive(),
  records: z.array(z.object({ id: z.string(), publishedAt: z.iso.date(), editions: z.object({ en: edition, fr: edition }) })),
  corrections: z.array(edition.extend({ id: z.string(), event: z.literal('erratum'), language: z.enum(['en', 'fr']),
    publishedAt: z.iso.date(), citedOriginalIssueDate: z.iso.date().nullable().optional(), citedOriginalPublications: z.array(z.string()) })).default([]),
  correctionAvailability: z.array(z.object({ id: z.string(), language: z.literal('en'), issueDate: z.iso.date(),
    status: z.literal('publisher-declared-french-only'), citationUrl: z.string() })).default([]),
});

export function validatedGazetteCorrections(correctionManifest: string, originalManifest: string): GazetteCorrection[] {
  const notice = lifecycle.parse(readVerifiedGazetteLifecycle(correctionManifest));
  const original = lifecycle.parse(readVerifiedGazetteLifecycle(originalManifest));
  if (!notice.correctionAvailability.length) throw new Error('The verified issue has no publisher-declared French-only correction.');
  return notice.correctionAvailability.map((availability) => {
    const erratum = notice.corrections.find((row) => row.id === availability.id && row.language === 'fr');
    const entry = original.records.find((row) => row.id === availability.id);
    const erratumToken = /\/(erratum(?:-errata)?)-fra\.html$/u.exec(erratum?.citationUrl ?? '')?.[1];
    const originalIndex = 'https://gazette.gc.ca/rp-pr/p2/' + original.issueDate.slice(0, 4) + '/' + original.issueDate + '/html/index-fra.html';
    if (!entry || !erratum || !erratumToken || availability.issueDate !== notice.issueDate || erratum.publishedAt !== notice.issueDate ||
        erratum.citedOriginalIssueDate !== original.issueDate || entry.publishedAt !== original.issueDate ||
        !erratum.citedOriginalPublications.includes(originalIndex)) {
      throw new Error('Gazette correction does not cite this verified original issue: ' + availability.id);
    }
    const originals = (language: 'en' | 'fr') => ({
      ...entry.editions[language], recordId: gazetteRecordId(gazetteIssueKey(original, language), 'sor-' + entry.id.split('-')[1]),
    });
    const item = GazetteCorrectionSchema.parse({
      registrationNumber: entry.id,
      original: { issueDate: original.issueDate, volume: original.volume, issueNumber: original.issueNumber,
        editions: { en: originals('en'), fr: originals('fr') } },
      correction: { issueDate: notice.issueDate, volume: notice.volume, issueNumber: notice.issueNumber,
        editions: { en: { status: availability.status, citationUrl: availability.citationUrl },
          fr: { status: 'published', title: erratum.title, citationUrl: erratum.citationUrl,
            recordId: gazetteRecordId(gazetteIssueKey(notice, 'fr'), erratumToken) } } },
    });
    if (!isVerifiedGazetteCorrection(item)) throw new Error('Gazette erratum archive supplied conflicting source metadata.');
    return item;
  });
}

function feedRecord(record: GazetteCorrection, corrected: boolean) {
  const edition = record.original.editions.fr;
  const notice = record.correction.editions.fr;
  const registration = record.registrationNumber.replace('SOR/', 'DORS/');
  const label = corrected ? notice.title : edition.title;
  const citationUrl = corrected ? notice.citationUrl : edition.citationUrl;
  return { id: edition.recordId, label, citationUrl,
    publicationDate: corrected ? record.correction.issueDate : record.original.issueDate,
    searchText: normalizeForSearch([label, registration].join(' ')),
    fingerprint: createHash('sha256').update(JSON.stringify(corrected ? record : edition)).digest('hex'),
  };
}

export function importVerifiedGazetteCorrections(db: DatabaseSync, records: readonly GazetteCorrection[]) {
  const find = db.prepare('SELECT payload FROM gazette_corrections WHERE registration_number=? AND issue_date=?');
  const original = db.prepare('SELECT citation_url FROM gazette_records WHERE id=?');
  const put = db.prepare('INSERT INTO gazette_corrections (registration_number, issue_date, payload) VALUES (?,?,?) ' +
    'ON CONFLICT(registration_number, issue_date) DO UPDATE SET payload=excluded.payload');
  db.exec('BEGIN IMMEDIATE');
  try {
    initializeSourceFeed(db);
    const result = records.map((record) => {
      const { registrationNumber } = record;
      const { issueDate } = record.correction;
      const payload = JSON.stringify(record);
      const prior = find.get(registrationNumber, issueDate) as { payload: string } | undefined;
      if (prior?.payload === payload) return { registrationNumber, issueDate, status: 'unchanged' };
      const previous = prior && GazetteCorrectionSchema.parse(JSON.parse(prior.payload));
      if (previous && (!isVerifiedGazetteCorrection(previous) ||
          previous.original.editions.fr.recordId !== record.original.editions.fr.recordId)) {
        throw new Error('The stored Gazette correction has conflicting original publication metadata.');
      }
      for (const edition of Object.values(record.original.editions)) {
        if (original.get(edition.recordId)?.['citation_url'] !== edition.citationUrl) {
          throw new Error('Import the verified original Gazette issue before its correction: ' + edition.recordId);
        }
      }
      put.run(registrationNumber, issueDate, payload);
      const originalKey = gazetteIssueKey(record.original, 'fr');
      recordSourceChanges(db, { source: 'gazette', part: 'II', language: 'fr', editionId: gazetteIssueId(originalKey),
        publicationDate: originalKey.issueDate }, [feedRecord(previous ?? record, !!previous)], [feedRecord(record, true)]);
      return { registrationNumber, issueDate, status: 'imported' };
    });
    db.exec('COMMIT');
    return result;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
