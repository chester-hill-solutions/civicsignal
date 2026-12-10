import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { briefKeyText, parseBriefKey, type BriefSourceKey } from '../src/web/brief-citation';
import {
  BRIEF_DOCUMENT_SCHEMA_VERSION, UnsupportedBriefDocumentVersion, briefDocumentFingerprint,
  briefDocumentMigrations, briefDocumentSchema, briefDocumentText, migrateBriefDocument,
  validateBriefDocument,
} from '../src/web/brief-document';

const fixture: unknown = JSON.parse(readFileSync(new URL('./fixtures/brief-document/v1.json', import.meta.url), 'utf8'));

function uuid(index: number): string {
  return '00000000-0000-4000-8000-' + String(index).padStart(12, '0');
}

const text = (value: string) => ({ type: 'text' as const, text: value });
const unverified = (index: number, value: string) => ({ type: 'unverified' as const, id: uuid(index), text: value });
const citation = (index: number, sourceKey: BriefSourceKey) => ({
  type: 'citation' as const, id: uuid(index), sourceKey,
  snapshot: { citation: 'Source ' + index, sourceUrl: 'https://example.test/source/' + index, language: sourceKey[2],
    origin: 'official' as const, observedAt: '2026-12-03T18:00:00Z' },
});

function paragraph(content: unknown[], index = 1): unknown {
  return { type: 'paragraph', id: uuid(index), content };
}

function documentOf(...blocks: unknown[]): unknown {
  return { schemaVersion: 1, blocks };
}

function issueMessages(raw: unknown): string[] {
  const result = briefDocumentSchema.safeParse(raw);
  return result.success ? [] : result.error.issues.map(issue => issue.message);
}

function issuePaths(raw: unknown): string[] {
  const result = briefDocumentSchema.safeParse(raw);
  return result.success ? [] : result.error.issues.map(issue => issue.path.join('.'));
}

const statuteKey: BriefSourceKey = [false, 'act-1', 'en'];

describe('brief document v1', () => {
  it('migrates the v1 fixture and validates every block and inline type', () => {
    const migrated = migrateBriefDocument(fixture);
    expect(migrated.schemaVersion).toBe(BRIEF_DOCUMENT_SCHEMA_VERSION);
    expect([...new Set(migrated.blocks.map(block => block.type))].sort()).toEqual(['bullet', 'heading', 'note', 'paragraph']);
    expect([...new Set(migrated.blocks.flatMap(block => block.content).map(run => run.type))].sort())
      .toEqual(['citation', 'text', 'unverified']);
    for (const run of migrated.blocks.flatMap(block => block.content)) {
      if (run.type === 'citation') expect(parseBriefKey(briefKeyText(run.sourceKey))).not.toBeNull();
    }
    expect(migrated).toEqual(validateBriefDocument(fixture));
    expect(migrated).toEqual(briefDocumentSchema.parse(fixture));
  });

  it('raises UnsupportedBriefDocumentVersion for unknown or missing versions', () => {
    for (const raw of [{ schemaVersion: 2, blocks: [] }, { blocks: [] }, null, { schemaVersion: '1', blocks: [] },
      { schemaVersion: -1, blocks: [] }]) {
      expect(() => migrateBriefDocument(raw)).toThrow(UnsupportedBriefDocumentVersion);
    }
    try {
      migrateBriefDocument({ schemaVersion: 2, blocks: [] });
    } catch (error) {
      expect(error).toBeInstanceOf(UnsupportedBriefDocumentVersion);
      expect((error as UnsupportedBriefDocumentVersion).version).toBe(2);
    }
  });

  it('keeps the migration registry ordered and contiguous', () => {
    briefDocumentMigrations.forEach((migration, index) => {
      expect(migration.from).toBe(index + 1);
      expect(migration.to).toBe(migration.from + 1);
    });
    expect(briefDocumentMigrations.at(-1)?.to ?? 1).toBe(BRIEF_DOCUMENT_SCHEMA_VERSION);
  });

  it('merges adjacent text runs and drops empty ones without mutating the input', () => {
    const raw = documentOf(paragraph([text('The Act '), text(''), text('requires '), citation(2, statuteKey), text('notice.')]));
    expect(issueMessages(raw)).toContain('adjacent-text-runs');
    expect(validateBriefDocument(raw).blocks[0]?.content).toEqual([
      text('The Act requires '), citation(2, statuteKey), text('notice.'),
    ]);
    expect((raw as { blocks: { content: unknown[] }[] }).blocks[0]?.content).toHaveLength(5);
  });

  it('rejects malformed current documents and enforces every bound', () => {
    expect(issueMessages(documentOf(paragraph([text('One')], 1), paragraph([text('Two')], 1)))).toContain('duplicate-block-id');
    expect(issueMessages(documentOf(paragraph([citation(2, statuteKey), citation(2, statuteKey)])))).toContain('duplicate-inline-id');
    expect(issuePaths(documentOf(...Array.from({ length: 201 }, (_, index) => paragraph([text('Block')], index + 1)))))
      .toContain('blocks');
    expect(issuePaths(documentOf(paragraph(Array.from({ length: 51 }, (_, index) =>
      index % 2 ? unverified(index + 2, 'Note') : text('Run')))))).toContain('blocks.0.content');
    expect(issueMessages(documentOf(paragraph([text('Lead'), ...Array.from({ length: 21 }, (_, index) => citation(index + 2, statuteKey))]))))
      .toContain('too-many-citations');
    expect(issueMessages(documentOf({ type: 'heading', id: uuid(1), level: 1, content: [text('a'.repeat(201))] })))
      .toContain('block-text-too-long');
    expect(issueMessages(documentOf({ type: 'bullet', id: uuid(1), content: [text('a'.repeat(1001))] })))
      .toContain('block-text-too-long');
    const badUrl = { ...citation(2, statuteKey), snapshot: { ...citation(2, statuteKey).snapshot, sourceUrl: 'javascript:alert(1)' } };
    expect(issueMessages(documentOf(paragraph([badUrl])))).toContain('source-url-must-be-http');
    expect(issueMessages(documentOf(paragraph([{ type: 'citation', id: uuid(2),
      sourceKey: [false, 'act-1', 'de'], snapshot: citation(2, statuteKey).snapshot }])))).not.toHaveLength(0);
    expect(issueMessages(documentOf(paragraph([])))).not.toHaveLength(0);
    const parsed = briefDocumentSchema.parse(documentOf(paragraph([
      { type: 'text', text: 'Hi', checkKey: [uuid(3), '2026-12-03T18:00:05Z'] },
    ])));
    expect(parsed.blocks[0]?.content[0]).toEqual(text('Hi'));
  });

  it('keeps the 256 KiB version cap', () => {
    const under = documentOf(...Array.from({ length: 50 }, (_, index) => paragraph([text('a'.repeat(4000))], index + 1)));
    expect(() => validateBriefDocument(under)).not.toThrow();
    const over = documentOf(...Array.from({ length: 70 }, (_, index) => paragraph([text('a'.repeat(4000))], index + 1)));
    expect(issueMessages(over)).toContain('document-too-large');
  });

  it('renders deterministic plain text with document-order citation numbers', () => {
    const document = briefDocumentSchema.parse(documentOf(
      { type: 'heading', id: uuid(1), level: 2, content: [text('Overview')] },
      paragraph([text('First '), citation(2, statuteKey), text(' and '), citation(3, [true, 'gaz-1', 'fr'])], 4),
      { type: 'bullet', id: uuid(5), content: [text('See '), citation(6, statuteKey)] },
      { type: 'note', id: uuid(7), author: 'Avery', content: [text('Check this.')] },
      paragraph([unverified(8, 'Unconfirmed claim.')], 9),
    ));
    const expected = ['Overview', 'First [1] and [2]', '- See [1]', 'Staff analysis · Avery\nCheck this.', 'Unconfirmed claim.'].join('\n\n');
    expect(briefDocumentText(document)).toBe(expected);
    expect(briefDocumentText(document)).toBe(expected);
  });

  it('fingerprints the canonical document deterministically', async () => {
    const document = migrateBriefDocument(fixture);
    const head = { title: 'Policy file', language: 'en' as const };
    const fingerprint = await briefDocumentFingerprint(document, head);
    expect(fingerprint).toMatch(/^[a-f0-9]{64}$/u);
    expect(await briefDocumentFingerprint(document, head)).toBe(fingerprint);
    expect(await briefDocumentFingerprint(document, { ...head, title: 'Other' })).not.toBe(fingerprint);
    expect(await briefDocumentFingerprint(document, { ...head, language: 'fr' })).not.toBe(fingerprint);
    expect(await briefDocumentFingerprint({ ...document, blocks: document.blocks.slice(1) }, head)).not.toBe(fingerprint);
    expect(await briefDocumentFingerprint(reverseKeys(document), head)).toBe(fingerprint);
  });
});

function reverseKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map(reverseKeys) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reverseKeys(item)])) as T;
  }
  return value;
}
