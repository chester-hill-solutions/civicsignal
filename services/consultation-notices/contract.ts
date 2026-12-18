import { z } from 'zod';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const count = z.number().int().positive();
const titles = z.object({ en: z.string(), fr: z.string() });

/**
 * The publisher moved this family from /data/recombinant-published-schema/ to
 * /data/recombinant/published-schema/ (301). Receipts pinned before the move name the
 * old URL, so both generations stay valid: a pinned receipt must replay unchanged.
 */
export const CONSULTATION_SCHEMA_URLS = [
  'https://open.canada.ca/data/recombinant-published-schema/consultations.json',
  'https://open.canada.ca/data/recombinant/published-schema/consultations.json',
] as const;

const sourceSchema = (input: string | readonly [string, ...string[]], extension: string, limit: number) => z.object({
  input: typeof input === 'string' ? z.literal(input) : z.enum(input), archivedAs: z.string(), bytes: count.max(limit), sha256: digest,
}).refine(source => source.archivedAs === `consultations/sources/${source.sha256}.${extension}`);

/** The verified consultations publication a notices run pins, as the producer writes it. */
export const receiptSchema = z.object({ instanceId: z.string(), observedAt: z.iso.datetime(),
  sources: z.object({
    csv: sourceSchema('https://open.canada.ca/static/consultations_open.csv', 'csv', 16 * 1024 ** 2),
    schema: sourceSchema(CONSULTATION_SCHEMA_URLS, 'json', 512 * 1024),
  }),
  published: z.object({ revision: digest, observedAt: z.iso.datetime(), rows: count,
    sampleId: z.string(), sampleTitles: titles }),
  lookup: z.object({ id: z.string(), titles }),
});

/** Names the failing field: a bare ZodError cost a source read to diagnose once. */
export function parsePinnedReceipt(raw: unknown) {
  const parsed = receiptSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(issue => (issue.path.join('.') || '(root)') + ': ' + issue.message).join('; ');
    throw new Error('The pinned consultations receipt does not match its contract: ' + fields);
  }
  return parsed.data;
}
