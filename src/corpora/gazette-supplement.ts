import { z } from 'zod';

export const GazetteSupplementIssueSchema = z.strictObject({
  part: z.literal('II'),
  language: z.enum(['en', 'fr']),
  issueDate: z.iso.date(),
  volume: z.number().int().positive(),
  supplementNumber: z.number().int().positive(),
});

const regularReference = z.strictObject({
  issueDate: z.iso.date(),
  issueNumber: z.number().int().positive(),
  citationUrl: z.url({ protocol: /^https$/ }),
});

export const GazetteSupplementRecordSchema = GazetteSupplementIssueSchema.extend({
  id: z.string().min(1).max(500),
  editionType: z.literal('supplement'),
  kind: z.literal('instrument'),
  parentIssueNumber: z.number().int().min(1).max(99),
  title: z.string().trim().min(1).max(2000),
  registrationNumber: z.string().regex(/^(?:SOR|DORS)\/\d{4}-[1-9]\d*$/u),
  registrationDate: z.iso.date(),
  citationUrl: z.url({ protocol: /^https$/ }),
  pdfUrl: z.url({ protocol: /^https$/ }),
  regularIssueReferences: z.array(regularReference).min(1),
});

export type GazetteSupplementIssueKey = z.infer<typeof GazetteSupplementIssueSchema>;
export type GazetteSupplementRecord = z.infer<typeof GazetteSupplementRecordSchema>;

export function gazetteSupplementIssueId(key: GazetteSupplementIssueKey): string {
  return ['gazette', 'supplement', 'pii', key.language, key.issueDate, 'v' + key.volume, 's' + key.supplementNumber].join(':');
}

export function gazetteSupplementRecordId(key: GazetteSupplementIssueKey, registration: string): string {
  return gazetteSupplementIssueId(key) + ':sor-' + registration.split('/')[1];
}

export function parseGazetteSupplementRecordId(id: string): GazetteSupplementIssueKey | undefined {
  const match = /^gazette:supplement:pii:(en|fr):(\d{4}-\d{2}-\d{2}):v([1-9]\d*):s([1-9]\d*):sor-\d{4}-[1-9]\d*$/u.exec(id);
  if (!match) return undefined;
  const result = GazetteSupplementIssueSchema.safeParse({
    part: 'II', language: match[1], issueDate: match[2], volume: Number(match[3]), supplementNumber: Number(match[4]),
  });
  return result.success ? result.data : undefined;
}

export function isVerifiedGazetteSupplementRecord(record: GazetteSupplementRecord): boolean {
  const [prefix, year, suffix] = record.registrationNumber.split(/[/\-]/u);
  const languageCode = record.language === 'en' ? 'eng' : 'fra';
  const issueBase = (date: string) => ['https://gazette.gc.ca/rp-pr/p2', date.slice(0, 4), date].join('/');
  const article = ['html/sor-dors' + suffix, languageCode].join('-') + '.html';
  const pdf = '/pdf/g2-' + record.volume + String(record.parentIssueNumber).padStart(2, '0') + 'sup.pdf';
  return prefix === (record.language === 'en' ? 'SOR' : 'DORS') &&
    record.id === gazetteSupplementRecordId(record, record.registrationNumber) &&
    record.registrationDate <= record.issueDate && record.registrationDate.slice(0, 4) === year &&
    record.citationUrl === issueBase(record.issueDate) + '/' + article && record.pdfUrl === issueBase(record.issueDate) + pdf &&
    record.regularIssueReferences.every((item) => item.issueDate > record.issueDate &&
      item.citationUrl === issueBase(item.issueDate) + '/' + article);
}
