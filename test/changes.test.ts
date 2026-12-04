import { afterEach, describe, expect, it } from 'vitest';
import { parseChangesQuery, readStatuteChanges, validateChangesRequest } from '../src/routes/changes';
import { RequestInputError } from '../src/http';
import { UnsupportedCoverageError } from '../src/corpora/registry';
import { sqliteCorpus } from './helpers/sqlite-corpus';
import type { CorpusContext } from '../src/corpora/types';

const open: ReturnType<typeof sqliteCorpus>[] = [];
afterEach(() => { for (const fixture of open.splice(0)) fixture.close(); });

function fixture() {
  const fixture = sqliteCorpus();
  open.push(fixture);
  const insert = fixture.sqlite.prepare(`INSERT INTO corpus_changes (id, corpus_id, change, row_id,
    instrument, citation, section, heading, status, summary, source_url, occurred_at, recorded_at)
    VALUES (?, 'statutes-canada', ?, ?, 'Competition Act', 'C-34', '36', 'Recovery of damages',
    'in-force', 'SECRET FULL TEXT MUST NOT BE EMITTED', ?, ?, '2026-03-03T00:00:00Z')`);
  insert.run(7, 'removed', 'gone', 'https://laws-lois.justice.gc.ca/en/acts/C-34/section-36.html', '2026-03-02');
  insert.run(2, 'added', 'new', 'javascript:alert(1)', '2026-02-28');
  insert.run(5, 'changed', 'updated', 'https://laws-lois.justice.gc.ca/en/acts/C-34/section-36.html', '2026-03-01T14:30:00Z');
  const ctx: CorpusContext = { db: fixture.db, fetch, now: () => new Date('2026-03-03') };
  return { ...fixture, ctx };
}

describe('statute change feed', () => {
  it('paginates actual SQLite rows in stable ingestion-event order without leaking text', async () => {
    const { ctx, statements } = fixture();
    const first = await readStatuteChanges({ limit: 2 }, ctx);
    expect(first.items.map((item) => item.id)).toEqual([2, 5]);
    expect(first.hasMore).toBe(true);
    expect(first.nextAfter).toBe(5);
    expect(first.items[0]?.sourceUrl).toBeNull();
    expect(first.items[1]?.sourceUrl).toContain('laws-lois.justice.gc.ca');
    expect(first.provenance.attribution).toContain('Government of Canada');
    expect(first.provenance.note).toContain('do not establish');
    expect(JSON.stringify(first)).not.toContain('SECRET FULL TEXT');
    expect(statements[0]).not.toMatch(/summary|SELECT \*/i);
    const next = await readStatuteChanges({ after: first.nextAfter, limit: 2 }, ctx);
    expect(next.items.map((item) => item.id)).toEqual([7]);
    expect(next.hasMore).toBe(false);
    expect(next.nextAfter).toBe(7);
  });

  it('includes the full calendar day and respects exact UTC timestamps and change kind', async () => {
    const { ctx } = fixture();
    expect((await readStatuteChanges({ since: '2026-03-01', until: '2026-03-01' }, ctx)).items.map((item) => item.id)).toEqual([5]);
    expect((await readStatuteChanges({ until: '2026-03-01T14:30:00Z', change: 'changed' }, ctx)).items.map((item) => item.id)).toEqual([5]);
    expect((await readStatuteChanges({ until: '2026-03-01T14:29:59Z' }, ctx)).items.map((item) => item.id)).toEqual([2]);
  });

  it('makes an exhausted feed explicit without resetting the cursor', async () => {
    const { ctx } = fixture();
    expect(await readStatuteChanges({ after: 7 }, ctx)).toMatchObject({ items: [], count: 0, after: 7, nextAfter: 7, hasMore: false });
  });

  it('distinguishes an absent store from a valid empty feed', async () => {
    await expect(readStatuteChanges({}, { fetch, now: () => new Date() })).rejects.toBeInstanceOf(UnsupportedCoverageError);
    const { ctx } = fixture();
    ctx.db = { prepare() { throw new Error('database offline'); } };
    await expect(readStatuteChanges({}, ctx)).rejects.toThrow('database offline');
  });

  it.each([
    { after: -1 }, { after: 1.5 }, { after: Number.MAX_SAFE_INTEGER + 1 },
    { limit: 0 }, { limit: 101 }, { limit: Infinity }, { limit: 1.5 },
    { since: '2026-02-30' }, { until: '2026-13-01' }, { since: '2026-03-01T99:00:00Z' },
    { since: '2026-03-02', until: '2026-03-01' },
  ])('rejects invalid bounds before touching the database: %j', async (request) => {
    const { ctx, statements } = fixture();
    await expect(readStatuteChanges(request, ctx)).rejects.toBeInstanceOf(RequestInputError);
    expect(statements).toHaveLength(0);
  });

  it('filters the exact source ID and inclusive recorded window before paging', async () => {
    const { ctx, sqlite, statements } = fixture();
    ctx.corpusAvailability = { 'statutes-canada': { available: true, reason: 'Fixture publication',
      revision: 'snapshot-revision', asOf: '2026-03-01', lastRunAt: '2026-03-03T00:00:00Z' } };
    const insert = sqlite.prepare(`INSERT INTO corpus_changes (id, corpus_id, change, row_id, instrument, citation, section,
      occurred_at, recorded_at, summary) VALUES (?, 'statutes-canada', ?, ?, 'Competition Act', 'C-34', '36', ?, ?, 'source text')`);
    insert.run(1, 'added', 'acts-fr-5487', '2026-03-01', '2026-03-02T08:00:00Z');
    insert.run(4, 'added', 'acts-en-5487', '2026-03-01', '2026-03-02T07:59:59.999Z');
    insert.run(8, 'changed', 'acts-en-5487', '2026-02-28', '2026-03-02T08:00:00.000Z');
    insert.run(9, 'changed', 'acts-en-5488', '2026-02-28', '2026-03-02T09:00:00.000Z');
    insert.run(11, 'removed', 'acts-en-5487', '2026-03-02T10:00:00Z', '2026-03-03T08:00:00.000Z');
    insert.run(12, 'added', 'acts-en-5487', '2026-03-03', '2026-03-03T08:00:00.001Z');
    const scope = { sourceId: 'acts-en-5487', language: 'en' as const,
      recordedSince: '2026-03-02T08:00:00Z', recordedUntil: '2026-03-03T08:00:00Z' };
    const first = await readStatuteChanges({ scope, limit: 1 }, ctx);
    expect(first).toMatchObject({
      scope: { sourceId: scope.sourceId, language: 'en' },
      recordedWindow: { since: scope.recordedSince, until: scope.recordedUntil },
      coverage: { status: 'observed-only', revision: 'snapshot-revision', asOf: '2026-03-01', lastRunAt: '2026-03-03T00:00:00Z' },
      items: [{ id: 8, rowId: scope.sourceId, change: 'changed', occurredAt: '2026-02-28', recordedAt: '2026-03-02T08:00:00.000Z' }],
      count: 1, nextAfter: 8, hasMore: true,
    });
    expect(JSON.stringify(first)).not.toContain('source text');
    expect(statements[0]).toContain('INDEXED BY idx_corpus_changes_row');
    const next = await readStatuteChanges({ scope, limit: 1, after: first.nextAfter }, ctx);
    expect(next).toMatchObject({ items: [{ id: 11, change: 'removed' }], count: 1, nextAfter: 11, hasMore: false });
    const empty = await readStatuteChanges({ scope: { ...scope, sourceId: 'acts-en-5489' } }, ctx);
    expect(empty).toMatchObject({ items: [], count: 0, hasMore: false, coverage: { status: 'observed-only' } });
    delete ctx.corpusAvailability;
    await expect(readStatuteChanges({ scope }, ctx)).rejects.toBeInstanceOf(UnsupportedCoverageError);
  });

  it('validates URL input without coercing blanks, fractions, duplicates or unknown filters', () => {
    expect(parseChangesQuery(new URL('https://api.example/api/changes?after=5&limit=10&since=2026-03-01&change=removed'))).toMatchObject({ after: 5, limit: 10, change: 'removed' });
    for (const query of ['limit=', 'limit=1.5', 'limit=2&limit=3', 'after=-1', 'since=yesterday', 'change=deleted', 'topic=housing']) {
      expect(() => parseChangesQuery(new URL(`https://api.example/api/changes?${query}`))).toThrow(RequestInputError);
    }
    expect(() => parseChangesQuery(new URL('https://api.example/api/changes?corpus=news-canada'))).toThrow(UnsupportedCoverageError);
    expect(validateChangesRequest({})).toMatchObject({ after: 0, limit: 50 });
  });

  it('requires an exact workspace, language and ordered UTC recorded window of at most 30 days', () => {
    const url = new URL('https://api.example/api/changes?workspace=pilot&sourceId=regulations-fr-301&language=fr&recordedSince=2026-03-01T09:15:00Z&recordedUntil=2026-03-31T09:15:00Z');
    expect(parseChangesQuery(url)).toMatchObject({ scope: { sourceId: 'regulations-fr-301', language: 'fr' } });
    for (const name of ['workspace', 'sourceId', 'language', 'recordedSince', 'recordedUntil']) {
      const incomplete = new URL(url);
      incomplete.searchParams.delete(name);
      expect(() => parseChangesQuery(incomplete)).toThrow(RequestInputError);
    }
    for (const [name, value] of [
      ['sourceId', 'regulations-en-301'], ['sourceId', 'regulations-fr-301%'], ['language', 'both'],
      ['sourceId', 'regulations-fr-sor-2020-35-36-4'], ['sourceId', 'regulations-fr-301-2'],
      ['recordedUntil', '2026-03-31T09:15:00.001Z'], ['recordedUntil', '2026-03-01T09:14:59Z'],
      ['recordedSince', '2026-03-01'], ['recordedSince', '2026-02-30T09:15:00Z'],
      ['since', '2026-03-01'], ['change', 'added'],
    ] as const) {
      const invalid = new URL(url);
      invalid.searchParams.set(name, value);
      expect(() => parseChangesQuery(invalid)).toThrow(RequestInputError);
    }
    url.searchParams.append('sourceId', 'regulations-fr-302');
    expect(() => parseChangesQuery(url)).toThrow(RequestInputError);
  });
});
