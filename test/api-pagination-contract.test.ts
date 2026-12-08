import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildGedsOpenApi } from '../src/geds/openapi';
import { committeeStudyOpenApi } from '../src/routes/committee-study-openapi';
import { consultationsOpenApi } from '../src/routes/consultations-openapi';
import { fundingOpenApi } from '../src/routes/funding-openapi';
import { gazetteOpenApi } from '../src/routes/gazette-openapi';
import { hansardOpenApi } from '../src/routes/hansard-openapi';
import { parliamentCatalogueOpenApi } from '../src/routes/parliament-catalogue-openapi';
import { writtenQuestionOpenApi } from '../src/routes/written-questions-openapi';

/**
 * The closed vocabulary of the list-key and pagination contract. A new member
 * must be added here, used by a MATRIX row, and documented in
 * docs/API-PAGINATION-CONTRACT.md, or the vocabulary test below fails.
 */
type ListKey = 'items' | 'matches' | 'records' | 'results' | 'events' | 'named array' | 'single object';
type PaginationIdiom = 'nextOffset' | 'nextCursor' | 'nextAfter+hasMore' | 'offset/limit echo' | 'cursor+hasMore' | 'none' | 'topK';

/**
 * One row per route family. The family names, list keys and pagination idioms
 * must appear verbatim in the contract document's matrix.
 */
const MATRIX = [
  { family: 'Discovery and health documents', example: '/health', listKey: 'single object', pagination: 'none' },
  { family: 'Federal statutes', example: '/api/statutes', listKey: 'items', pagination: 'none' },
  { family: 'Brief', example: '/api/brief', listKey: 'named array', pagination: 'none' },
  { family: 'Statute changes', example: '/api/changes', listKey: 'items', pagination: 'nextAfter+hasMore' },
  { family: 'Semantic match', example: '/api/match', listKey: 'matches', pagination: 'topK' },
  { family: 'Chat', example: '/api/chat', listKey: 'single object', pagination: 'none' },
  { family: 'Funding programmes', example: '/api/funding-programs', listKey: 'items', pagination: 'nextOffset' },
  { family: 'Consultations', example: '/api/consultations', listKey: 'items', pagination: 'nextOffset' },
  { family: 'Departmental publications', example: '/api/departmental-publications', listKey: 'items', pagination: 'nextCursor' },
  { family: 'Federal directory (GEDS)', example: '/api/organizations', listKey: 'items', pagination: 'offset/limit echo' },
  { family: 'Parliament catalogue', example: '/api/parliament/{collection}', listKey: 'items', pagination: 'nextOffset' },
  { family: 'Bill trace brief', example: '/api/bills/{parliament}/{session}/{number}/brief', listKey: 'records', pagination: 'none' },
  { family: 'Committee study brief', example: '/api/committees/house/ENVI/studies/freshwater/brief', listKey: 'events', pagination: 'none' },
  { family: 'Workspace feed', example: '/api/workspace/feed', listKey: 'records', pagination: 'none' },
  { family: 'Workspace record', example: '/api/workspace/record', listKey: 'single object', pagination: 'none' },
  { family: 'Workspace related search', example: '/api/workspace/related', listKey: 'results', pagination: 'none' },
  { family: 'Committee corpus', example: '/api/committees/search', listKey: 'items', pagination: 'offset/limit echo' },
  { family: 'ParlVu live', example: '/api/parlvu/live', listKey: 'single object', pagination: 'none' },
  { family: 'Gazette search', example: '/api/gazette', listKey: 'items', pagination: 'none' },
  { family: 'Gazette changes', example: '/api/gazette/changes', listKey: 'events', pagination: 'cursor+hasMore' },
  { family: 'Hansard lists', example: '/api/debates/house', listKey: 'items', pagination: 'none' },
  { family: 'Hansard changes', example: '/api/debates/house/changes', listKey: 'events', pagination: 'cursor+hasMore' },
  { family: 'Written questions', example: '/api/written-questions', listKey: 'items', pagination: 'none' },
  { family: 'Written question chunks', example: '/api/written-questions/{session}/{number}/{language}/chunks', listKey: 'named array', pagination: 'offset/limit echo' },
] as const satisfies readonly { family: string; example: string; listKey: ListKey; pagination: PaginationIdiom }[];

const LIST_KEYS = {
  items: true,
  matches: true,
  records: true,
  results: true,
  events: true,
  'named array': true,
  'single object': true,
} as const satisfies Record<ListKey, true>;

const PAGINATION_IDIOMS = {
  nextOffset: true,
  nextCursor: true,
  'nextAfter+hasMore': true,
  'offset/limit echo': true,
  'cursor+hasMore': true,
  none: true,
  topK: true,
} as const satisfies Record<PaginationIdiom, true>;

const CONTRACT = readFileSync(new URL('../docs/API-PAGINATION-CONTRACT.md', import.meta.url), 'utf8');

function tableRows(markdown: string): string[][] {
  return markdown.split('\n')
    .filter((line) => line.startsWith('| '))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
}

describe('list-key and pagination matrix', () => {
  it('covers exactly the documented vocabulary', () => {
    expect(new Set(MATRIX.map((row) => row.listKey))).toEqual(new Set(Object.keys(LIST_KEYS)));
    expect(new Set(MATRIX.map((row) => row.pagination))).toEqual(new Set(Object.keys(PAGINATION_IDIOMS)));
  });

  it('matches the published contract document row for row', () => {
    const rows = tableRows(CONTRACT);
    for (const row of MATRIX) {
      const documented = rows.filter((cells) => cells[0] === row.family);
      expect(documented, row.family).toHaveLength(1);
      expect(documented[0][1], row.family).toContain(row.example);
      expect(documented[0][2], row.family).toBe(row.listKey);
      expect(documented[0][3], row.family).toBe(row.pagination);
    }
    const documentedFamilies = rows
      .map((cells) => cells[0])
      .filter((family) => family !== 'Family' && family !== '---');
    expect(new Set(documentedFamilies)).toEqual(new Set(MATRIX.map((row) => row.family)));
  });

  it('documents only known list keys and pagination idioms', () => {
    for (const cells of tableRows(CONTRACT)) {
      if (cells[0] === 'Family' || cells[0] === '---') continue;
      expect(LIST_KEYS, cells[0]).toHaveProperty(cells[2]);
      expect(PAGINATION_IDIOMS, cells[0]).toHaveProperty(cells[3]);
    }
  });
});

type OasCase = {
  family: string;
  /** Any OpenAPI emitter. The document is opaque JSON, introspected at runtime below. */
  spec: () => unknown;
  path: string;
  /** Top-level response property that carries the list (the array's own name for a named array). */
  property: string;
  /** Pagination properties that must also be top-level, when the idiom has them. */
  pagination?: readonly string[];
};

/**
 * One representative route per OAS-backed family. Every spec here describes its
 * 200 body, so none is skipped; a family whose spec does not describe the body
 * would have to say so in a comment instead of asserting.
 */
const OAS_CASES: readonly OasCase[] = [
  { family: 'Funding programmes', spec: fundingOpenApi, path: '/api/funding-programs', property: 'items', pagination: ['nextOffset'] },
  { family: 'Consultations', spec: consultationsOpenApi, path: '/api/consultations', property: 'items', pagination: ['nextOffset'] },
  { family: 'Parliament catalogue', spec: parliamentCatalogueOpenApi, path: '/api/parliament/bills', property: 'items', pagination: ['nextOffset'] },
  { family: 'Gazette search', spec: gazetteOpenApi, path: '/api/gazette', property: 'items' },
  { family: 'Hansard lists', spec: hansardOpenApi, path: '/api/debates/house', property: 'items' },
  { family: 'Gazette changes', spec: gazetteOpenApi, path: '/api/gazette/changes', property: 'events', pagination: ['nextCursor', 'hasMore'] },
  { family: 'Written questions', spec: writtenQuestionOpenApi, path: '/api/written-questions', property: 'items' },
  { family: 'Written question chunks', spec: writtenQuestionOpenApi,
    path: '/api/written-questions/{session}/{number}/{language}/chunks', property: 'chunks',
    pagination: ['offset', 'limit', 'total', 'hasMore'] },
  { family: 'Committee corpus', spec: committeeStudyOpenApi, path: '/api/committees/search', property: 'items',
    pagination: ['offset', 'limit', 'hasMore'] },
  { family: 'Federal directory (GEDS)', spec: buildGedsOpenApi, path: '/api/organizations', property: 'items', pagination: ['page'] },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function child(value: Record<string, unknown>, key: string): Record<string, unknown> {
  return isRecord(value[key]) ? value[key] : {};
}

/** Walk a JSON document by property names, returning undefined when a step is absent. */
function dig(value: unknown, keys: readonly string[]): unknown {
  let current = value;
  for (const key of keys) {
    if (!isRecord(current)) return undefined;
    current = current[key];
  }
  return current;
}

function dereference(schema: Record<string, unknown>, root: Record<string, unknown>): Record<string, unknown> {
  let current = schema;
  const seen = new Set<string>();
  while (typeof current.$ref === 'string') {
    const ref = current.$ref;
    if (seen.has(ref)) return current;
    seen.add(ref);
    const name = ref.split('/').pop() ?? '';
    const candidate = child(root, '$defs')[name] ?? child(child(root, 'components'), 'schemas')[name];
    current = isRecord(candidate) ? candidate : {};
  }
  return current;
}

/** Top-level property names of a 200 schema, following refs and every union branch. */
function topLevelProperties(schema: Record<string, unknown>, root: Record<string, unknown> = schema): Set<string> {
  const resolved = dereference(schema, root);
  const branches = Array.isArray(resolved.anyOf) ? resolved.anyOf
    : Array.isArray(resolved.oneOf) ? resolved.oneOf : undefined;
  if (branches) {
    return new Set(branches.flatMap((branch) => (isRecord(branch) ? [...topLevelProperties(branch, root)] : [])));
  }
  return new Set(Object.keys(child(resolved, 'properties')));
}

function responseSchema(document: unknown, path: string): Record<string, unknown> {
  const schema = dig(document, ['paths', path, 'get', 'responses', '200', 'content', 'application/json', 'schema']);
  if (!isRecord(schema)) throw new Error(`No 200 JSON schema for ${path}`);
  return schema;
}

describe('OpenAPI documents declare the published list keys', () => {
  it.each(OAS_CASES)('$family: $path', ({ spec, path, property, pagination }) => {
    const properties = topLevelProperties(responseSchema(spec(), path));
    expect(properties).toContain(property);
    for (const field of pagination ?? []) expect(properties).toContain(field);
  });
});
