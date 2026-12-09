import { z } from 'zod';
import {
  briefCheckKeySchema, briefCitationSnapshotSchema, briefKeyText, briefLanguageSchema, briefSourceKeySchema,
  numberBriefCitations, type BriefLanguage,
} from './brief-citation';

// The key shape is owned by brief-citation.ts; re-export it here so document
// consumers get the full contract from one module, as the design requires.
export { briefCheckKeySchema, briefLanguageSchema, briefSourceKeySchema } from './brief-citation';

/**
 * The brief document model, version 1.
 *
 * Write-current-only, migrate-on-read: a writer always stores
 * BRIEF_DOCUMENT_SCHEMA_VERSION, and a reader runs migrateBriefDocument over
 * whatever version it finds. Old rows are never rewritten. To change the
 * shape, follow docs/design/2026-12-07-brief-authoring-surface.md 8.2 A:
 * bump the version, append a migration, add a fixture for the old version.
 */

export const BRIEF_DOCUMENT_SCHEMA_VERSION = 1;
export const briefDocumentMaxBytes = 256 * 1024;
export const briefDocumentMaxBlocks = 200;
export const briefDocumentMaxRuns = 50;
export const briefDocumentMaxCitationsPerBlock = 20;
export const briefDocumentMaxHeadingLength = 200;
export const briefDocumentMaxBulletLength = 1000;

const id = z.uuid();
const textRun = z.object({ type: z.literal('text'), text: z.string().min(1).max(4000) });
const citationRun = z.object({
  type: z.literal('citation'),
  id,
  sourceKey: briefSourceKeySchema,
  checkKey: briefCheckKeySchema.optional(),
  snapshot: briefCitationSnapshotSchema,
});
const unverifiedRun = z.object({ type: z.literal('unverified'), id, text: z.string().min(1).max(4000) });
const inlineRun = z.discriminatedUnion('type', [textRun, citationRun, unverifiedRun]);
export type BriefInline = z.infer<typeof inlineRun>;

const common = { id, content: z.array(inlineRun).min(1).max(briefDocumentMaxRuns) };
export const briefBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('heading'), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), ...common }),
  z.object({ type: z.literal('paragraph'), ...common }),
  z.object({ type: z.literal('bullet'), ...common }),
  z.object({ type: z.literal('note'), noteId: z.uuid().optional(), author: z.string().max(120).nullable(), ...common }),
]);
export type BriefBlock = z.infer<typeof briefBlockSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}

function blockTextCap(type: BriefBlock['type']): number | null {
  if (type === 'heading') return briefDocumentMaxHeadingLength;
  if (type === 'bullet') return briefDocumentMaxBulletLength;
  return null;
}

function checkBlock(block: BriefBlock, blockIndex: number, blockIds: Set<string>, inlineIds: Set<string>, context: z.RefinementCtx) {
  const path = ['blocks', blockIndex];
  if (blockIds.has(block.id)) context.addIssue({ code: 'custom', path: [...path, 'id'], message: 'duplicate-block-id' });
  blockIds.add(block.id);
  let textLength = 0;
  let citations = 0;
  block.content.forEach((run, runIndex) => {
    if (run.type === 'text') {
      textLength += run.text.length;
      if (block.content[runIndex - 1]?.type === 'text') {
        context.addIssue({ code: 'custom', path: [...path, 'content', runIndex], message: 'adjacent-text-runs' });
      }
      return;
    }
    if (inlineIds.has(run.id)) context.addIssue({ code: 'custom', path: [...path, 'content', runIndex, 'id'], message: 'duplicate-inline-id' });
    inlineIds.add(run.id);
    if (run.type === 'unverified') { textLength += run.text.length; return; }
    citations += 1;
    if (!isHttpUrl(run.snapshot.sourceUrl)) {
      context.addIssue({ code: 'custom', path: [...path, 'content', runIndex, 'snapshot', 'sourceUrl'], message: 'source-url-must-be-http' });
    }
  });
  if (citations > briefDocumentMaxCitationsPerBlock) context.addIssue({ code: 'custom', path, message: 'too-many-citations' });
  const cap = blockTextCap(block.type);
  if (cap !== null && textLength > cap) context.addIssue({ code: 'custom', path, message: 'block-text-too-long' });
}

export const briefDocumentSchema = z.object({
  schemaVersion: z.literal(BRIEF_DOCUMENT_SCHEMA_VERSION),
  blocks: z.array(briefBlockSchema).max(briefDocumentMaxBlocks),
}).superRefine((document, context) => {
  const blockIds = new Set<string>();
  const inlineIds = new Set<string>();
  document.blocks.forEach((block, blockIndex) => checkBlock(block, blockIndex, blockIds, inlineIds, context));
  if (new TextEncoder().encode(JSON.stringify(document)).byteLength > briefDocumentMaxBytes) {
    context.addIssue({ code: 'custom', path: [], message: 'document-too-large' });
  }
});
export type BriefDocument = z.infer<typeof briefDocumentSchema>;

type TextRunLike = { type: 'text'; text: string };

function isTextRun(value: unknown): value is TextRunLike {
  return isRecord(value) && value.type === 'text' && typeof value.text === 'string';
}

/**
 * Canonicalizes a raw document before validation: adjacent text runs are
 * merged and empty text runs dropped. Returns a new value; never mutates input.
 */
export function normalizeBriefDocument(raw: unknown): unknown {
  if (!isRecord(raw) || !Array.isArray(raw.blocks)) return raw;
  return {
    ...raw,
    blocks: raw.blocks.map(block => {
      if (!isRecord(block) || !Array.isArray(block.content)) return block;
      const content: unknown[] = [];
      for (const run of block.content) {
        if (isTextRun(run) && run.text === '') continue;
        const previous = content.at(-1);
        if (isTextRun(run) && isTextRun(previous)) {
          content[content.length - 1] = { ...previous, text: previous.text + run.text };
          continue;
        }
        content.push(run);
      }
      return { ...block, content };
    }),
  };
}

/** The read boundary: normalize, then validate against the current shape. */
export function validateBriefDocument(raw: unknown): BriefDocument {
  return briefDocumentSchema.parse(normalizeBriefDocument(raw));
}

export class UnsupportedBriefDocumentVersion extends Error {
  constructor(readonly version: unknown) {
    super(`Unsupported brief document schema version: ${String(version)}`);
    this.name = 'UnsupportedBriefDocumentVersion';
  }
}

export type BriefDocumentMigration = {
  from: number;
  to: number;
  migrate: (document: unknown) => unknown;
};

/**
 * Ordered, append-only migration registry. Never edit or remove an old entry:
 * add { from: N, to: N + 1, migrate } and the vN fixture, then update the
 * current schema. At version 1 there is nothing to migrate.
 */
export const briefDocumentMigrations: readonly BriefDocumentMigration[] = [];

function documentVersion(document: unknown): number {
  if (!isRecord(document) || typeof document.schemaVersion !== 'number' || !Number.isSafeInteger(document.schemaVersion)) {
    throw new UnsupportedBriefDocumentVersion(isRecord(document) ? document.schemaVersion : undefined);
  }
  return document.schemaVersion;
}

/**
 * Migrates a stored document to the current version and validates it.
 * Raises UnsupportedBriefDocumentVersion for a version this build cannot
 * read; it never silently passes an unknown shape.
 */
export function migrateBriefDocument(raw: unknown): BriefDocument {
  let document = raw;
  let version = documentVersion(document);
  if (version > BRIEF_DOCUMENT_SCHEMA_VERSION) throw new UnsupportedBriefDocumentVersion(version);
  while (version < BRIEF_DOCUMENT_SCHEMA_VERSION) {
    const migration = briefDocumentMigrations.find(entry => entry.from === version);
    if (!migration) throw new UnsupportedBriefDocumentVersion(version);
    document = migration.migrate(document);
    version = migration.to;
  }
  return validateBriefDocument(document);
}

function inlineText(content: readonly BriefInline[], numbers: ReadonlyMap<string, number>): string {
  return content.map(run => {
    if (run.type === 'text' || run.type === 'unverified') return run.text;
    const number = numbers.get(briefKeyText(run.sourceKey));
    return number === undefined ? '' : `[${number}]`;
  }).join('');
}

function blockText(block: BriefBlock, numbers: ReadonlyMap<string, number>): string {
  const body = inlineText(block.content, numbers);
  if (block.type === 'bullet') return `- ${body}`;
  if (block.type === 'note') return block.author ? `Staff analysis · ${block.author}\n${body}` : `Staff analysis\n${body}`;
  return body;
}

/**
 * Deterministic plain text: headings as lines, bullets prefixed "- ",
 * citations as [n] by document order, notes as "Staff analysis · author"
 * plus body. Stored in the version row's text column for copy and preview.
 */
export function briefDocumentText(document: BriefDocument): string {
  const citationKeys = document.blocks
    .flatMap(block => block.content)
    .flatMap(run => run.type === 'citation' ? [briefKeyText(run.sourceKey)] : []);
  const numbers = numberBriefCitations(citationKeys);
  return document.blocks.map(block => blockText(block, numbers)).join('\n\n');
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value).filter(key => value[key] !== undefined).sort()
      .map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * SHA-256 of the canonical JSON [schemaVersion, title, language, blocks].
 * The client sends it as expectedFingerprint; the server recomputes it.
 */
export async function briefDocumentFingerprint(
  document: BriefDocument,
  { title, language }: { title: string; language: BriefLanguage },
): Promise<string> {
  const payload = canonicalJson([document.schemaVersion, title, language, document.blocks]);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
