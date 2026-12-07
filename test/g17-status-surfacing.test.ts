import { describe, expect, it } from 'vitest';
import { citeProvision } from '../src/mcp/cite';
import { statusTally } from '../src/mcp/server';
import { buildBrief } from '../src/routes/brief';
import { STATUTES_CANADA } from '../src/corpora/policies';
import type { CorpusItem, RawCorpusItem } from '@chester-hill-solutions/corpus';
import type { Corpus, CorpusContext } from '../src/corpora/types';

/**
 * G-17: a client that ignores a row's status will cite non-law. The exact
 * citation surfaces therefore have to say the status in the summary itself,
 * not only in a nested field a caller may skip.
 */

function fakeDb(rows: Record<string, unknown>[]): CorpusContext['db'] {
  return {
    prepare() {
      return {
        bind() {
          return { async all<T = unknown>() { return { results: rows as T[] }; } };
        },
      };
    },
  };
}

const ctx = (db: CorpusContext['db']): CorpusContext =>
  ({ db, fetch: globalThis.fetch, now: () => new Date('2026-12-06T00:00:00Z') });

const BASE_ROW = {
  id: 'acts-en-privacy-90',
  corpus_id: 'statutes-canada',
  act: 'Privacy Act',
  citation: 'P-21',
  section: '90',
  heading: null,
  text: '[Amendment]',
  source_url: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-90.html',
  jurisdiction: 'CA',
  topics: null,
  language: 'en',
};

describe('G-17 status surfacing', () => {
  it('names a placeholder in the MCP citation summary without calling it not in force', async () => {
    const result = await citeProvision(
      { act: 'Privacy Act', section: '90' },
      ctx(fakeDb([{ ...BASE_ROW, status: 'placeholder', in_force: 1 }])),
    );
    expect(result.items[0]).toMatchObject({ status: 'placeholder', inForce: true });
    expect(result.summary).toContain('placeholder');
    expect(result.summary).not.toContain('not in force');
  });

  it('names a repealed provision as repealed and not in force in the MCP citation summary', async () => {
    const result = await citeProvision(
      { act: 'Privacy Act', section: '90' },
      ctx(fakeDb([{ ...BASE_ROW, status: 'repealed', in_force: 0, text: '[Repealed]' }])),
    );
    expect(result.items[0]).toMatchObject({ status: 'repealed', inForce: false });
    expect(result.summary).toContain('repealed');
    expect(result.summary).toContain('not in force');
  });

  it.each([
    { status: 'placeholder', inForce: true },
    { status: 'repealed', inForce: false },
  ])('exposes status and inForce on the brief citation for a $status row', async ({ status, inForce }) => {
    const row: RawCorpusItem = {
      corpusId: 'statutes-canada',
      kind: 'statute',
      id: 'acts-en-privacy-90',
      title: 'Privacy Act s. 90',
      body: '[Amendment]',
      citationUrl: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-90.html',
      source: 'Government of Canada',
      extra: { act: 'Privacy Act', section: '90', status, inForce },
    };
    const statute: Corpus = {
      id: 'statutes-canada',
      policy: STATUTES_CANADA,
      supports: () => true,
      retrieve: async (query) => (query.act === 'Privacy Act' ? [row] : []),
    };
    const brief = await buildBrief(
      { topic: 'Privacy Act', citation: { act: 'Privacy Act', section: '90' } },
      { fetch: globalThis.fetch, now: () => new Date('2026-12-06T00:00:00Z') },
      [statute],
    );
    expect(brief.citation).toMatchObject({ resolved: true, status, inForce });
  });

  it('keeps placeholder and repealed rows in the brief and tallies them in the MCP summary', async () => {
    const rows: RawCorpusItem[] = [
      {
        corpusId: 'statutes-canada', kind: 'statute', id: 'acts-en-privacy-90',
        title: 'Privacy Act s. 90', body: '[Amendment]',
        citationUrl: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-90.html',
        source: 'Government of Canada',
        extra: { act: 'Privacy Act', section: '90', status: 'placeholder', inForce: true },
      },
      {
        corpusId: 'statutes-canada', kind: 'statute', id: 'acts-en-privacy-91',
        title: 'Privacy Act s. 91', body: '[Repealed]',
        citationUrl: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-91.html',
        source: 'Government of Canada',
        extra: { act: 'Privacy Act', section: '91', status: 'repealed', inForce: false },
      },
    ];
    const statute: Corpus = {
      id: 'statutes-canada',
      policy: STATUTES_CANADA,
      supports: () => true,
      retrieve: async () => rows,
    };
    const brief = await buildBrief(
      { topic: 'Privacy Act' },
      { fetch: globalThis.fetch, now: () => new Date('2026-12-06T00:00:00Z') },
      [statute],
    );
    // No row is filtered; the summary carries the warning instead.
    expect(brief.legislation.map((item) => item.id)).toEqual(['acts-en-privacy-90', 'acts-en-privacy-91']);
    expect(statusTally(brief.legislation)).toBe(' (1 placeholder, 1 repealed)');
  });

  it('tallies a not-in-force row that has no recorded status', () => {
    const item = (extra: Record<string, unknown>): CorpusItem => ({
      corpusId: 'statutes-canada', kind: 'statute', id: 'x', title: 'x',
      citationUrl: 'https://example.invalid/x', source: 'Government of Canada',
      extra, redistribution: 'open', attribution: 'Source: Justice Laws Website.',
    });
    expect(statusTally([])).toBe('');
    expect(statusTally([item({ inForce: true })])).toBe('');
    expect(statusTally([item({ inForce: false })])).toBe(' (1 not in force)');
    expect(statusTally([item({ status: 'in-force', inForce: true }), item({ status: 'placeholder', inForce: true }),
      item({ status: 'repealed', inForce: false })])).toBe(' (1 placeholder, 1 repealed)');
  });
});
