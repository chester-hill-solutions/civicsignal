import { z } from 'zod';
import { foldAccents } from '../text';

export const gazettePageLimit = 20;
const gazetteGapCountLimit = 100;
export const gazetteLanguages = ['en', 'fr'] as const;
export type GazetteLanguage = typeof gazetteLanguages[number];

const term = z.string().trim().min(1).max(300).refine(value => Boolean(foldAccents(value)) && !/\p{Cc}/u.test(value));
const optionalTerm = z.string().trim().max(300)
  .refine(value => value === '' || (Boolean(foldAccents(value)) && !/\p{Cc}/u.test(value)));
export const gazetteTermsForm = z.object({ termEn: optionalTerm, termFr: optionalTerm })
  .refine(terms => Boolean(terms.termEn || terms.termFr), { path: ['termEn'] });
export const gazetteWatchForm = z.object({ language: z.enum(gazetteLanguages), version: z.uuid() });
const eventKey = z.string().regex(/^[a-f0-9]{64}$/u);
export const gazetteSaveForm = gazetteWatchForm.extend({ pageId: z.uuid(), eventKey });

/** A live regular Parts I–II record discovered in the feed, saved by reference. */
export const gazetteLiveSaveForm = z.object({
  recordId: z.string().trim().min(1).max(500),
  title: z.string().trim().min(1).max(600),
  citationUrl: z.string().max(1500).refine(isOfficialGazetteUrl),
  part: z.enum(['I', 'II']),
  publicationDate: z.iso.date(),
});

export const gazetteMetadataKind = z.enum(['added', 'corrected', 'removed']);
export const gazettePart = z.enum(['I', 'II']);

export function isOfficialGazetteUrl(value: string) {
  try {
    const url = new URL(value);
    return url.origin === 'https://gazette.gc.ca' && !url.username && !url.password;
  } catch {
    return false;
  }
}

const gazetteEvent = z.object({
  eventKey, label: z.string().min(1).max(600), citationUrl: z.string().max(1500).refine(isOfficialGazetteUrl),
  kind: gazetteMetadataKind, part: gazettePart, editionId: z.string().min(1).max(300),
  publicationDate: z.iso.date(), observedAt: z.iso.datetime(),
  matches: z.object({ before: z.boolean(), after: z.boolean() }),
  durableIdentity: z.object({ position: z.number().int().positive() }).optional(),
});

export const gazettePage = z.object({
  term, language: z.enum(gazetteLanguages), baseline: z.boolean(), hasMore: z.boolean(), checkedAt: z.iso.datetime(),
  gapCount: z.number().int().min(0).max(gazetteGapCountLimit).optional(),
  editions: z.tuple([gazettePartSummary('I'), gazettePartSummary('II')]), events: z.array(gazetteEvent).max(gazettePageLimit),
  attribution: z.string().min(1).max(350),
});

function gazettePartSummary<Part extends 'I' | 'II'>(part: Part) {
  return z.object({ part: z.literal(part), editionCount: z.number().int().positive(), latest: z.iso.date() });
}

export type GazettePage = z.infer<typeof gazettePage>;
export type GazetteWatch = { language: GazetteLanguage; term: string; version: string; pageId: string | null; page: GazettePage | null };
export type GazetteReference = {
  sourceId: string; language: GazetteLanguage; citation: string; sourceUrl: string;
  gazette: { part: 'I' | 'II'; kind: z.infer<typeof gazetteMetadataKind>; publicationDate: string; observedAt: string };
};
