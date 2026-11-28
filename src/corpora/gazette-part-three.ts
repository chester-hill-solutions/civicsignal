import { z } from 'zod';

export const GAZETTE_PART_THREE_INTERNAL_PATH = '/part-iii/citation';

const year = z.int().min(1000).max(9999);
const chapter = z.int().positive();
const volume = z.int().min(1).max(999);
const number = z.int().min(1).max(99);
const officialUrl = z.url({ protocol: /^https$/u });

export const GazettePartThreeCitationIdentity = z.strictObject({ statuteYear: year, chapter });
export const GazettePartThreeCitationQuery = z.strictObject({
  statuteYear: z.string().regex(/^[1-9][0-9]{3}$/u).transform(Number).pipe(year),
  chapter: z.string().regex(/^[1-9][0-9]{0,15}$/u).transform(Number).pipe(chapter),
});

export const GazettePartThreeEdition = z.strictObject({
  title: z.string().trim().min(1).max(2000), citation: z.string().min(1).max(80), justiceUrl: officialUrl,
});

export const GazettePartThreeIssue = z.strictObject({
  part: z.literal('III'), volume, number, publicationDate: z.iso.date(), nominalVolumeYear: year,
  pdfUrl: officialUrl, pdfSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  indexUrls: z.strictObject({ en: officialUrl, fr: officialUrl }),
}).refine((issue) => {
  const base = `https://gazette.gc.ca/rp-pr/p3/${issue.nominalVolumeYear}`;
  const issueNumber = String(issue.volume).padStart(3, '0') + String(issue.number).padStart(2, '0');
  return issue.pdfUrl === `${base}/g3-${issueNumber}.pdf` && issue.indexUrls.en === `${base}/index-eng.html`
    && issue.indexUrls.fr === `${base}/index-fra.html`;
}, 'Part III citation files differ from the issue identity.');

export const GazettePartThreeRecord = GazettePartThreeCitationIdentity.extend({
  editions: z.strictObject({ en: GazettePartThreeEdition, fr: GazettePartThreeEdition }),
}).refine(({ statuteYear, chapter, editions }) => {
  const enCitation = /^S\.C\.\s+([0-9]{4}),\s+c\.\s*([1-9][0-9]*)$/iu.exec(editions.en.citation);
  const frCitation = /^L\.C\.\s+([0-9]{4}),\s+ch\.\s*([1-9][0-9]*)$/iu.exec(editions.fr.citation);
  const enUrl = /^https:\/\/laws-lois\.justice\.gc\.ca\/eng\/AnnualStatutes\/([0-9]{4})_([1-9][0-9]*)(?:\/|\/index\.html)?$/iu.exec(editions.en.justiceUrl);
  const frUrl = /^https:\/\/laws-lois\.justice\.gc\.ca\/fra\/LoisAnnuelles\/([0-9]{4})_([1-9][0-9]*)(?:\/|\/index\.html)?$/iu.exec(editions.fr.justiceUrl);
  return [enCitation, frCitation, enUrl, frUrl].every((match) =>
    match?.[1] === String(statuteYear) && match[2] === String(chapter));
}, 'The bilingual chapter citations differ from the statute identity.');

export const GazettePartThreeLookup = z.strictObject({ issue: GazettePartThreeIssue, record: GazettePartThreeRecord });
