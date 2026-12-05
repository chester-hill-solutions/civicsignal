import { z } from 'zod';
import { feedSourceKeys, readerContentStates } from './policy-file-feed';

export const relatedSearchRequestSchema = z.object({
  query: z.string().trim().min(3).max(2000),
  language: z.enum(['en', 'fr']),
  source: z.enum(['all', 'committee', 'committee-report', 'hansard']).default('all'),
  limit: z.number().int().min(1).max(20).default(8),
});

export const relatedSearchItemSchema = z.object({
  recordKey: z.string().min(1).max(300),
  source: z.enum(feedSourceKeys),
  title: z.string().min(1),
  meta: z.record(z.string(), z.unknown()),
  score: z.number().min(0).max(1),
  excerpt: z.string().optional(),
  reader: z.object({ path: z.string(), contentState: z.enum(readerContentStates) }),
});

export const relatedSearchResponseSchema = z.object({
  mode: z.literal('semantic-related'),
  trusted: z.literal(false),
  index: z.object({ name: z.string(), model: z.string(), dimensions: z.number().int().positive() }),
  items: z.array(relatedSearchItemSchema).max(20),
  coverage: z.array(z.object({ source: z.enum(feedSourceKeys), state: z.string() })),
  checkedAt: z.iso.datetime(),
});

export type RelatedSearchRequest = z.infer<typeof relatedSearchRequestSchema>;
export type RelatedSearchResponse = z.infer<typeof relatedSearchResponseSchema>;
