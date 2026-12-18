import { describe, expect, it } from 'vitest';
import { prepareWorkspaceFeed, WORKSPACE_FEED_PATH } from '../src/routes/workspace-feed';
import { materializeParliament } from '../scripts/materialize-parliament';
import { localD1 } from '../scripts/lib/local-d1';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

const observedAt = '2026-11-27T12:00:00Z';
const editions = {
  en: { title: 'Free Trade and Labour Mobility', status: 'Controlled fixture status EN',
    officialUrl: 'https://www.parl.ca/legisinfo/en/bill/45-1/c-5' },
  fr: { title: 'Libre-échange et mobilité de la main-d’œuvre', status: 'Statut du scénario de test FR',
    officialUrl: 'https://www.parl.ca/legisinfo/fr/projet-de-loi/45-1/c-5' },
};
const inventory = {
  collection: 'bills', session: '45-1', observedAt,
  records: (['en', 'fr'] as const).map(language => ({
    key: 'c-5', language, title: editions[language].title, summary: editions[language].status,
    details: { kind: 'bill', legisInfoId: 13547622, status: editions[language].status },
    date: '2025-06-06', url: editions[language].officialUrl,
  })),
};

async function feed(env: Env, query: string) {
  const prepare = prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?' + query));
  if (!prepare) throw new Error('feed route did not match');
  return await prepare(env, 'workspace-a')() as {
    records: Array<{ recordKey: string; source: string; kind: string; title: string; excerpt?: string;
      meta: { language?: string; officialUrl?: string; date?: string; dateISO?: string };
      bill?: Record<string, unknown>; reader: { contentState: string } }>;
    coverage: Array<{ source: string; state: string; note?: string }>;
    hiddenExclusionCount: number;
    checkedAt: string | null;
  };
}

describe('workspace feed retained bill catalogue', () => {
  it('serves materialized metadata-only bills with exact snapshot coverage', async () => {
    const fixture = testD1({ schema: '' });
    try {
      materializeParliament(fixture.sqlite, inventory);
      // Reads can overlap in D1; the local adapter needs its existing-read option to avoid nested transactions.
      const result = await feed({ CIVIC_DB: localD1(fixture.sqlite, { existingReadTransaction: true }),
        PARLIAMENT_CATALOGUE_PREVIEW: 'on' } as Env, 'termEn=labour&termFr=mobilite&language=fr');
      expect(result.records.map(record => record.recordKey)).toEqual(['bill:45-1/c-5:fr', 'bill:45-1/c-5:en']);
      for (const [index, language] of (['fr', 'en'] as const).entries()) {
        const { title, status, officialUrl } = editions[language];
        expect(result.records[index]).toMatchObject({
          source: 'bill', kind: 'bill', title,
          meta: { language, officialUrl, date: '2025-06-06', dateISO: '2025-06-06' },
          bill: { session: '45-1', key: 'c-5', legisInfoId: 13547622, status, firstReadingDate: '2025-06-06' },
          reader: { contentState: 'metadata-only' },
        });
        expect(result.records[index]?.excerpt).toBeUndefined();
      }
      const coverage = result.coverage.find(item => item.source === 'bill');
      expect(coverage).toMatchObject({ state: 'partial' });
      expect(coverage?.note).toContain('LEGISinfo session 45-1, bounded exact-term search of retained bill metadata only.');
      expect(coverage?.note).toContain('No live status check or exhaustive monitoring.');
      expect(coverage?.note).toContain('FR: retained snapshot observed 2026-11-27.');
      expect(coverage?.note).toContain('EN: retained snapshot observed 2026-11-27.');
      expect(result.checkedAt).toEqual(expect.any(String));
      for (const source of ['consultation', 'publication', 'funding', 'written-question']) {
        expect(result.coverage.find(item => item.source === source)).toMatchObject({ state: 'not-covered' });
      }
    } finally { fixture.close(); }
  });

  it('reports missing catalogue tables honestly without claiming a search', async () => {
    const fixture = testD1({ schema: '' });
    try {
      const result = await feed({ CIVIC_DB: localD1(fixture.sqlite, { existingReadTransaction: true }),
        PARLIAMENT_CATALOGUE_PREVIEW: 'on' } as Env, 'termEn=labour');
      expect(result.records).toEqual([]);
      expect(result.checkedAt).toBeNull();
      const coverage = result.coverage.find(item => item.source === 'bill');
      expect(coverage).toMatchObject({ state: 'unavailable' });
      expect(coverage?.note).toContain('EN: retained snapshot could not be read.');
      expect(coverage?.note).not.toContain('bounded exact-term search');
    } finally { fixture.close(); }
  });
});
