import { describe, expect, it } from 'vitest';
import type { RawCorpusItem } from '@chester-hill-solutions/corpus';
import { citeProvision } from '../src/mcp/cite';
import { statutesCorpus } from '../src/corpora/adapters';
import { STATUTES_CANADA } from '../src/corpora/policies';
import type { CorpusContext } from '../src/corpora/types';
import { buildBrief, resolveCitedProvision } from '../src/routes/brief';
import { sqliteCorpus } from './helpers/sqlite-corpus';

/**
 * A citation, resolved.
 *
 * This is the path an agent takes when someone asks about a provision by name.
 * It has to be an exact lookup, and it has to say whether the provision is in
 * force — including when it is not, because "it was repealed in 2010" is a
 * better answer than silence.
 *
 * The language matters here more than anywhere else. The two official versions
 * of a provision are separate rows with separate identifiers, so a lookup that
 * does not settle the language returns the wrong one of the two, or both.
 */

/** A fake database that records the SQL it was asked for. */
function fakeDb(rows: Record<string, unknown>[]): { db: CorpusContext['db']; sql: string[] } {
  const sql: string[] = [];
  return {
    sql,
    db: {
      prepare(statement: string) {
        sql.push(statement);
        return {
          bind() {
            return {
              async all<T = unknown>() {
                return { results: rows as T[] };
              },
            };
          },
        };
      },
    },
  };
}

function ctx(db: CorpusContext['db']): CorpusContext {
  return { db, fetch: globalThis.fetch, now: () => new Date('2026-10-20T00:00:00Z') };
}

const ENGLISH_PROVISION = {
  id: 'acts-en-c-34-36',
  corpus_id: 'statutes-canada',
  act: 'Competition Act',
  citation: 'C-34',
  section: '36',
  status: 'in-force',
  heading: 'Recovery of damages',
  text: '(1) Any person who has suffered loss or damage as a result of conduct contrary to Part VI…',
  source_url: 'https://laws-lois.justice.gc.ca/en/acts/C-34/section-36.html',
  jurisdiction: 'CA',
  in_force: 1,
  topics: null,
  language: 'en',
};

const FRENCH_PROVISION = {
  ...ENGLISH_PROVISION,
  id: 'acts-fr-c-34-36',
  act: 'Loi sur la concurrence',
  heading: 'Recouvrement des dommages-intérêts',
  text: "(1) Toute personne qui a subi un préjudice par suite d'un comportement contraire…",
  source_url: 'https://laws-lois.justice.gc.ca/fr/lois/C-34/section-36.html',
  language: 'fr',
};

describe('a citation, resolved', () => {
  it('finds the provision', async () => {
    const { db } = fakeDb([ENGLISH_PROVISION]);
    const result = await citeProvision({ act: 'Competition Act', section: '36' }, ctx(db));
    expect(result.requestedSection).toBe('36');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.id).toBe('acts-en-c-34-36');
    expect(result.items[0]!.citation).toBe('C-34');
    expect(result.items[0]!.citationUrl).toContain('/en/acts/C-34/');
  });

  it('says whether it is in force', async () => {
    const { db } = fakeDb([ENGLISH_PROVISION]);
    const result = await citeProvision({ act: 'Competition Act', section: '36' }, ctx(db));
    expect(result.items[0]!.inForce).toBe(true);
    expect(result.items[0]!.status).toBe('in-force');
    expect(result.summary).toContain('C-34');
  });

  /**
   * The useful answer to "what does section 9 say" is sometimes "it was
   * repealed in 2010". A corpus that cannot say so has thrown the answer away.
   */
  it('says when it was repealed rather than saying nothing', async () => {
    const { db } = fakeDb([
      {
        ...ENGLISH_PROVISION,
        id: 'acts-en-a-1-9',
        act: 'Privacy Act',
        section: '9',
        status: 'repealed',
        in_force: 0,
        text: '[Repealed, SOR/2010-20]',
      },
    ]);
    const result = await citeProvision({ act: 'Privacy Act', section: '9' }, ctx(db));
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.inForce).toBe(false);
    expect(result.items[0]!.status).toBe('repealed');
    expect(result.summary).toContain('not in force');
  });

  it('keeps placeholder provisions in force without calling them not in force', async () => {
    const { db } = fakeDb([
      {
        ...ENGLISH_PROVISION,
        id: 'acts-en-privacy-90',
        act: 'Privacy Act',
        citation: 'P-21',
        section: '90',
        status: 'placeholder',
        in_force: 1,
        text: '[Amendment]',
        source_url: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-90.html',
      },
    ]);
    const result = await citeProvision({ act: 'Privacy Act', section: '90' }, ctx(db));
    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      status: 'placeholder',
      inForce: true,
      citationUrl: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-90.html',
    });
    expect(result.summary).not.toContain('not in force');
  });

  it('keeps the requested subsection label while resolving the parent provision', async () => {
    const { db } = fakeDb([{
      ...ENGLISH_PROVISION,
      id: 'acts-en-privacy-49',
      act: 'Privacy Act',
      citation: 'P-21',
      section: '49',
      source_url: 'https://laws-lois.justice.gc.ca/en/acts/P-21/section-49.html',
    }]);
    const result = await citeProvision({ act: 'Privacy Act', section: '49(2)' }, ctx(db));
    expect(result).toMatchObject({
      requestedSection: '49(2)',
      items: [expect.objectContaining({ id: 'acts-en-privacy-49', title: expect.stringContaining('Privacy Act s. 49') })],
    });
  });

  it('says plainly when nothing matches', async () => {
    const { db } = fakeDb([]);
    const result = await citeProvision({ act: 'No Such Act', section: '1' }, ctx(db));
    expect(result.items).toHaveLength(0);
    expect(result.summary).toContain('no provision matches');
  });

  /**
   * A French instrument title names a French Act, so the lookup has to be made
   * in French — otherwise it asks the corpus for a French Act's title in the
   * English rows and finds nothing.
   */
  it('reads the language from the instrument title', async () => {
    const { db, sql } = fakeDb([FRENCH_PROVISION]);
    const result = await citeProvision({ act: 'Loi sur la concurrence', section: '36' }, ctx(db));
    expect(result.language).toBe('fr');
    expect(sql[0]).toContain('language = ?');
  });

  it('lets an explicit language win over the title', async () => {
    const { db, sql } = fakeDb([ENGLISH_PROVISION]);
    const result = await citeProvision(
      { act: 'Loi sur la concurrence', section: '36', language: 'en' },
      ctx(db),
    );
    expect(result.language).toBe('en');
    expect(sql[0]).toContain('language = ?');
  });

  it('does not filter when the title says nothing about the language', async () => {
    const { db, sql } = fakeDb([ENGLISH_PROVISION]);
    await citeProvision({ act: 'Competition Act', section: '36' }, ctx(db));
    expect(sql[0]).toContain('language = ?');
  });
});

/**
 * One resolution, two surfaces.
 *
 * The MCP cite tool and the brief's citation block answer the same question, so
 * they must select the same row from the same corpus response: in force over
 * repealed, matched on the normalized section label, mapped through the corpus
 * policy exactly once.
 */
describe('a citation resolves through the canonical path', () => {
  function insertProvision(
    sqlite: ReturnType<typeof sqliteCorpus>['sqlite'],
    row: { id: string; act: string; language: 'en' | 'fr'; inForce: boolean; status: string; text: string },
  ): void {
    sqlite.prepare(`INSERT INTO statute_sections
      (id, corpus_id, act, section, heading, text, source_url, jurisdiction, in_force, topics, search_text, citation, language, status)
      VALUES (?, 'statutes-canada', ?, '5', ?, ?, ?, 'CA', ?, NULL, ?, 'S-1', ?, ?)`)
      .run(
        row.id, row.act, `${row.act} s. 5`, row.text,
        `https://laws-lois.justice.gc.ca/${row.language}/acts/S-1/section-5.html`,
        row.inForce ? 1 : 0, row.text, row.language, row.status,
      );
  }

  it.each([
    { language: 'en' as const, act: 'Shared Act', live: 'acts-en-shared-5', repealed: 'acts-en-shared-5-repealed' },
    { language: 'fr' as const, act: 'Loi partagée', live: 'acts-fr-partagee-5', repealed: 'acts-fr-partagee-5-repealed' },
  ])('selects the same $language provision as the brief citation', async ({ language, act, live, repealed }) => {
    const fixture = sqliteCorpus();
    try {
      insertProvision(fixture.sqlite, { id: repealed, act, language, inForce: false, status: 'repealed', text: '[Repealed]' });
      insertProvision(fixture.sqlite, { id: live, act, language, inForce: true, status: 'in-force', text: 'Live provision' });
      const context: CorpusContext = { db: fixture.db, fetch: globalThis.fetch, now: () => new Date('2026-10-20T00:00:00Z') };
      const cited = await citeProvision({ act, section: '5', language }, context);
      const brief = await buildBrief(
        { topic: 'shared provision', citation: { act, section: '5' }, include: ['statutes-canada'], language },
        context,
        [statutesCorpus],
      );
      const item = brief.citation?.item;
      expect(item?.id).toBe(live);
      expect(cited.items[0]).toMatchObject({
        id: item?.id,
        title: item?.title,
        language: item?.language,
        status: item?.extra?.['status'],
        inForce: item?.extra?.['inForce'],
        citation: item?.extra?.['citation'],
        citationUrl: item?.citationUrl,
        text: item?.body,
      });
      expect(cited.items.map(({ id }) => id)).toContain(repealed);
    } finally {
      fixture.close();
    }
  });

  it('prefers the in-force copy regardless of the order the corpus returns rows', () => {
    const raw = (inForce: boolean, id: string): RawCorpusItem => ({
      corpusId: 'statutes-canada',
      kind: 'statute',
      id,
      title: `Shared Act s. 5 ${id}`,
      body: inForce ? 'Live provision' : '[Repealed]',
      citationUrl: `https://example.test/${id}`,
      source: 'Government of Canada',
      extra: { act: 'Shared Act', section: '5', inForce, status: inForce ? 'in-force' : 'repealed' },
    });
    const resolved = resolveCitedProvision(
      [raw(false, 'acts-en-shared-5-repealed'), raw(true, 'acts-en-shared-5')],
      STATUTES_CANADA,
      '5(2)',
    );
    expect(resolved.selected?.id).toBe('acts-en-shared-5');
    expect(resolved.items.map(({ id }) => id)).toEqual(['acts-en-shared-5', 'acts-en-shared-5-repealed']);
  });
});

