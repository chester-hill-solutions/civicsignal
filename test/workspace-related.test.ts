import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/types';
import { prepareWorkspaceRelated, WORKSPACE_RELATED_PATH } from '../src/routes/workspace-related';
import { HANSARD_FEDERAL } from '../src/corpora/policies';
import { testD1 } from './helpers/d1';

const vector = Array.from({ length: 768 }, (_, i) => Math.sin(i));
const env = (matches: unknown[] = [], bindings: Record<string, unknown> = {}) => ({
  AI: { run: async () => ({ data: [{ embedding: vector }] }) },
  VECTORIZE_RELATED: { query: async () => ({ matches }) },
  ...bindings,
} as unknown as Env);

async function committeeDb(records: { id: string; delivery?: string }[] = []) {
  const schema = readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8');
  const { db } = testD1({ schema });
  for (const record of records) {
    const metadata = record.delivery ? `{"delivery":"${record.delivery}"}` : '{}';
    await db.prepare(`INSERT INTO cc_records(session,id,language,kind,chamber,committee_id,title,url,status,metadata_json)
      VALUES ('45-1','${record.id}','en','brief','house','house-hesa','Title ${record.id}',
        'https://example.test/${record.id}','indexed','${metadata}')`).run();
  }
  return db;
}

const semanticMatch = (recordKey: string, excerpt: string, score = 0.9, source = 'committee') =>
  ({ id: recordKey + '#0', score, metadata: { recordKey, source, kind: 'brief', title: 'Related title',
    language: 'en', excerpt, chunkIndex: 0 } });

async function related(matches: unknown[], bindings: Record<string, unknown> = {}) {
  const prepare = prepareWorkspaceRelated(new URL('https://example.test' + WORKSPACE_RELATED_PATH +
    '?question=housing&language=en&limit=5'));
  if (!prepare) throw new Error('related route did not match');
  return prepare(env(matches, bindings))();
}

describe('semantic-related API', () => {
  it('returns an explicitly untrusted, separate result set with coverage and explanations', async () => {
    const prepare = prepareWorkspaceRelated(new URL('https://example.test' + WORKSPACE_RELATED_PATH +
      '?question=cosmetics+regulation&termEn=cosmetic&termFr=cosm%C3%A9tique&language=en&limit=5'));
    if (!prepare) throw new Error('related route did not match');
    const db = await committeeDb([{ id: 'a', delivery: 'excerpt' }]);
    const response = await prepare(env([
      { id: 'committee:a:en#2', score: 0.64, metadata: { recordKey: 'committee:a:en', source: 'committee', kind: 'brief',
        title: 'Cosmetics regulation brief', language: 'en', date: '2026-11-18', citationUrl: 'https://example.test/a',
        excerpt: 'Ingredient labelling and safety testing.', chunkIndex: 2 } },
      { id: 'committee:a:en#4', score: 0.71, metadata: { recordKey: 'committee:a:en', source: 'committee', kind: 'brief',
        title: 'Cosmetics regulation brief', language: 'en', excerpt: 'A better chunk.', chunkIndex: 4 } },
      { id: 'committee:b:en#0', score: 0.1, metadata: { recordKey: 'committee:b:en', source: 'committee', kind: 'study',
        title: 'Below floor', language: 'en', excerpt: 'Weak.' } },
    ], { COMMITTEE_DB: db }))();
    expect(response.mode).toBe('semantic-related');
    expect(response.trusted).toBe(false);
    expect(response.results).toHaveLength(1);
    expect(response.results[0]).toMatchObject({ recordKey: 'committee:a:en', chunkIndex: 4, method: 'semantic',
      score: 0.71, excerpt: 'A better chunk.', contentState: 'excerpt' });
    expect(response.queries.length).toBeGreaterThan(0);
    expect(response.coverage.map(item => item.source)).toEqual(['committee', 'committee-report', 'hansard']);
    expect(response.note).toContain('untrusted');
  });

  it('merges exact-term committee rows ahead of the semantic list with an explicit label', async () => {
    const schema = readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8');
    const { db } = testD1({ schema });
    await db.prepare(`INSERT INTO cc_records(session,id,language,kind,chamber,committee_id,title,url,status,metadata_json)
      VALUES ('45-1','house-hesa-study-1','en','study','house','house-hesa','Cosmetics regulation study',
        'https://example.test/study','indexed','{"publicationDate":"2026-01-02"}')`).run();
    await db.prepare(`INSERT INTO cc_passages(session,language,document_id,position,text)
      VALUES ('45-1','en','house-hesa-study-1',0,'The committee studied cosmetics regulation and ingredient labelling.')`).run();
    await db.prepare("INSERT INTO cc_fts(cc_fts) VALUES('rebuild')").run();
    const prepare = prepareWorkspaceRelated(new URL('https://example.test' + WORKSPACE_RELATED_PATH +
      '?question=What+changed+in+cosmetics+regulation&termEn=cosmetic&language=en&limit=5'));
    if (!prepare) throw new Error('related route did not match');
    const response = await prepare({
      AI: { run: async () => ({ data: [{ embedding: vector }] }) },
      VECTORIZE_RELATED: { query: async () => ({ matches: [] }) },
      COMMITTEE_DB: db,
    } as unknown as Env)();
    expect(response.results[0]).toMatchObject({
      recordKey: 'committee:house-hesa-study-1:en', method: 'lexical', label: 'Term match + semantic', score: null,
    });
    expect(response.lexical?.count).toBe(1);
    expect(response.note).toContain('Term match + semantic');
  });

  it('fails closed when the preview index is not bound', async () => {
    const prepare = prepareWorkspaceRelated(new URL('https://example.test' + WORKSPACE_RELATED_PATH + '?question=housing'));
    if (!prepare) throw new Error('related route did not match');
    const response = await prepare({} as Env)();
    expect(response.results).toEqual([]);
    expect(response.note).toContain('not bound');
    expect(response.coverage.every(item => item.state === 'unavailable')).toBe(true);
  });

  it('excludes stale Vectorize hits whose D1 source row is missing (G-15 recheck)', async () => {
    const db = await committeeDb([{ id: 'present', delivery: 'excerpt' }]);
    const response = await related([
      semanticMatch('committee:present:en', 'Present excerpt.', 0.9),
      semanticMatch('committee:missing:en', 'Stale excerpt that must not be served.', 0.95),
      semanticMatch('hansard:hansard:en:sitting1:turn1', 'Stale Hansard excerpt.', 0.8, 'hansard'),
    ], { COMMITTEE_DB: db });
    expect(response.results).toHaveLength(1);
    expect(response.results.map(result => result.recordKey)).toEqual(['committee:present:en']);
  });

  it('serves no excerpt text for a metadata-only committee record (cap 0)', async () => {
    const db = await committeeDb([{ id: 'metaonly', delivery: 'metadata-only' }]);
    const response = await related([
      semanticMatch('committee:metaonly:en', 'Do not serve this excerpt.', 0.9),
    ], { COMMITTEE_DB: db });
    expect(response.results).toHaveLength(0);
    expect(response.results[0]?.excerpt ?? '').toHaveLength(0);
  });

  it('caps a cite-only Hansard excerpt at the Hansard policy bound', async () => {
    const schema = readFileSync('migrations/0001_init.sql', 'utf8');
    const { db } = testD1({ schema });
    await db.prepare(`INSERT INTO hansard_speeches(id,corpus_id,speaker,sitting_date,excerpt,source_url,search_text)
      VALUES ('hansard:en:sitting1:turn1','hansard-federal','A Speaker','2026-01-02','Stored excerpt',
        'https://www.ourcommons.ca/sitting1','housing')`).run();
    const longExcerpt = 'x'.repeat(HANSARD_FEDERAL.excerptMaxChars + 50);
    const response = await related([
      semanticMatch('hansard:hansard:en:sitting1:turn1', longExcerpt, 0.9, 'hansard'),
    ], { HANSARD_DB: db });
    expect(response.results).toHaveLength(1);
    expect(response.results[0]?.excerpt).toHaveLength(HANSARD_FEDERAL.excerptMaxChars);
    expect(response.results[0]?.excerpt).toBe('x'.repeat(HANSARD_FEDERAL.excerptMaxChars));
  });

  it('caps an excerpt-permitted committee excerpt at the existing 400 bound', async () => {
    const db = await committeeDb([{ id: 'openrow', delivery: 'excerpt' }]);
    const response = await related([
      semanticMatch('committee:openrow:en', 'y'.repeat(500), 0.9),
    ], { COMMITTEE_DB: db });
    expect(response.results).toHaveLength(1);
    expect(response.results[0]?.excerpt).toHaveLength(400);
    expect(response.results[0]?.excerpt).toBe('y'.repeat(400));
  });

  it('rejects unknown or repeated parameters before embedding', () => {
    expect(() => prepareWorkspaceRelated(new URL('https://example.test' + WORKSPACE_RELATED_PATH + '?question=x&limit=2&limit=3')))
      .toThrow(/once/);
    expect(() => prepareWorkspaceRelated(new URL('https://example.test' + WORKSPACE_RELATED_PATH + '?unknown=1')))
      .toThrow(/Unsupported/);
  });
});
