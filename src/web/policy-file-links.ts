import { z } from 'zod';

/**
 * The structural-link contract.
 *
 * This module is shared by the route (server) and the file UI (client). It has
 * no database imports: the attachment rule is a schema, and the UI needs the
 * same rule to decide whether a feed row can be linked.
 */
export const structuralLinkTargetTypes = ['bill', 'study', 'report', 'government-response'] as const;
export type StructuralLinkTargetType = typeof structuralLinkTargetTypes[number];
export const structuralLinkSources = ['bill', 'committee', 'committee-report'] as const;
export type StructuralLinkSource = typeof structuralLinkSources[number];

export const structuralLinkInput = z.object({
  source: z.enum(structuralLinkSources),
  targetType: z.enum(structuralLinkTargetTypes),
  recordKey: z.string().trim().min(1).max(300),
  kind: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(500),
  officialUrl: z.string().trim().max(1500).refine(value => value === '' || value.startsWith('https://'), 'https-url').optional(),
  language: z.enum(['en', 'fr']).optional(),
  date: z.string().trim().max(40).optional(),
}).superRefine((link, context) => {
  const allowed = link.source === 'bill' ? ['bill']
    : link.source === 'committee' ? ['study'] : ['report', 'government-response'];
  if (!allowed.includes(link.targetType)) {
    context.addIssue({ code: 'custom', path: ['targetType'], message: 'target-source-mismatch' });
  }
});
export type StructuralLinkInput = z.infer<typeof structuralLinkInput>;

export type PolicyFileStructuralLink = {
  source: StructuralLinkSource;
  targetType: StructuralLinkTargetType;
  recordKey: string;
  kind: string;
  title: string;
  officialUrl?: string;
  language?: 'en' | 'fr';
  date?: string;
  createdBy: string;
  createdAt: number;
};

/**
 * The link target a feed row can be attached as, or null when the row is not a
 * structural record. Bills stay unavailable until the bill feed is connected,
 * so the UI never offers a link that cannot be resolved.
 */
export function structuralTargetFor(record: { source: string; kind: string }): StructuralLinkTargetType | null {
  if (record.source === 'bill') return 'bill';
  if (record.source === 'committee' && record.kind === 'study') return 'study';
  if (record.source === 'committee-report' && record.kind === 'report') return 'report';
  if (record.source === 'committee-report' && record.kind === 'government-response') return 'government-response';
  return null;
}
