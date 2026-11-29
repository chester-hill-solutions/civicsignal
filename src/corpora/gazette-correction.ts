import { z } from 'zod';
import { GazetteIssueSchema, gazetteRecordId, isGazetteCitationForIssue, type GazetteIssueKey } from './gazette';

const registrationNumber = /^SOR\/\d{4}-[1-9]\d*$/u;
const original = z.strictObject({ title: z.string().min(1).max(2000), recordId: z.string().min(1),
  citationUrl: z.url({ protocol: /^https$/ }) });
const issue = GazetteIssueSchema.pick({ issueDate: true, volume: true, issueNumber: true });

export const GazetteCorrectionSchema = z.strictObject({
  registrationNumber: z.string().regex(registrationNumber),
  original: issue.extend({ editions: z.strictObject({ en: original, fr: original }) }),
  correction: issue.extend({ editions: z.strictObject({
    en: z.strictObject({ status: z.literal('publisher-declared-french-only'), citationUrl: z.url({ protocol: /^https$/ }) }),
    fr: original.extend({ status: z.literal('published') }),
  }) }),
});
export type GazetteCorrection = z.infer<typeof GazetteCorrectionSchema>;

export function canonicalGazetteRegistration(value: string): string | undefined {
  const normalized = value.trim().toUpperCase().replace(/^DORS\//u, 'SOR/');
  return registrationNumber.test(normalized) ? normalized : undefined;
}

export function gazetteIssueKey(edition: z.infer<typeof issue>, language: GazetteIssueKey['language']): GazetteIssueKey {
  return { part: 'II', language, issueDate: edition.issueDate, volume: edition.volume, issueNumber: edition.issueNumber };
}

export function isVerifiedGazetteCorrection(record: GazetteCorrection): boolean {
  if (record.original.issueDate >= record.correction.issueDate) return false;
  const token = 'sor-' + record.registrationNumber.split('-')[1];
  for (const language of ['en', 'fr'] as const) {
    const key = gazetteIssueKey(record.original, language);
    const { recordId, citationUrl } = record.original.editions[language];
    const file = '/sor-dors' + token.slice(4) + (language === 'en' ? '-eng.html' : '-fra.html');
    if (recordId !== gazetteRecordId(key, token) || !citationUrl.endsWith(file) || !isGazetteCitationForIssue(citationUrl, key)) return false;
  }
  const { en, fr } = record.correction.editions;
  const frenchKey = gazetteIssueKey(record.correction, 'fr');
  const match = /\/(erratum(?:-errata)?)-fra\.html$/u.exec(fr.citationUrl);
  return !!match?.[1] && en.citationUrl === fr.citationUrl.replace(/-fra\.html$/u, '-eng.html') &&
    fr.recordId === gazetteRecordId(frenchKey, match[1]) && isGazetteCitationForIssue(fr.citationUrl, frenchKey);
}
