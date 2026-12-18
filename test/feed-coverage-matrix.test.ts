import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepareWorkspaceFeed, WORKSPACE_FEED_PATH } from '../src/routes/workspace-feed';
import { localD1 } from '../scripts/lib/local-d1';
import { feedResponseSchema, feedSourceKeys, type FeedCoverage } from '../src/web/policy-file-feed';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

type FeedResult = {
  records: Array<{ recordKey: string; source: string }>;
  coverage: FeedCoverage[];
  hiddenExclusionCount: number;
  checkedAt: string | null;
};

async function feed(env: Env, query: string): Promise<FeedResult> {
  const prepare = prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?' + query));
  if (!prepare) throw new Error('feed route did not match');
  // Every route response must validate against the shared response schema.
  return feedResponseSchema.parse(await prepare(env, 'workspace-a')()) as FeedResult;
}

function coverageOf(result: FeedResult, source: string) {
  return result.coverage.find(item => item.source === source);
}

const previewOffExpectedConfigured: Record<string, { state: string; reason: string }> = {
  committee: { state: 'not-connected', reason: 'preview-disabled' },
  'committee-report': { state: 'not-connected', reason: 'preview-disabled' },
  hansard: { state: 'not-connected', reason: 'preview-disabled' },
  gazette: { state: 'not-connected', reason: 'preview-disabled' },
  bill: { state: 'not-connected', reason: 'preview-disabled' },
  consultation: { state: 'not-connected', reason: 'preview-disabled' },
  funding: { state: 'not-connected', reason: 'preview-disabled' },
  publication: { state: 'not-connected', reason: 'staged-not-connected' },
  'written-question': { state: 'not-connected', reason: 'staged-not-connected' },
  evidence: { state: 'not-retained', reason: 'producer-language-not-reported' },
  note: { state: 'not-retained', reason: 'producer-language-not-reported' },
};

describe('workspace feed source × language coverage matrix', () => {
  it('emits both EN and FR cells for all eleven sources with previews off, using closed cells only', async () => {
    const result = await feed({} as Env, 'termEn=housing');
    expect(result.coverage.map(item => item.source).sort()).toEqual([...feedSourceKeys].sort());
    for (const item of result.coverage) {
      expect(item.languages, item.source).toBeDefined();
      expect(item.languages?.en, item.source + ' en').toBeDefined();
      expect(item.languages?.fr, item.source + ' fr').toBeDefined();
      expect(item.languages?.en, item.source).toEqual(previewOffExpectedConfigured[item.source]);
      expect(item.languages?.fr, item.source)
        .toEqual({ state: 'not-configured', reason: 'missing-language-terms' });
      // Cells are closed values, never raw SQL/operator prose from the legacy note.
      for (const cell of [item.languages?.en, item.languages?.fr]) {
        expect(Object.keys(cell ?? {}).every(key =>
          ['state', 'reason', 'coverageThrough', 'runComplete', 'knownGapCount'].includes(key))).toBe(true);
        expect(JSON.stringify(cell)).not.toMatch(/Saved Gazette|preview is not enabled|retained snapshot|SELECT|storage is unavailable/iu);
      }
    }
    // Legacy aggregate state/note stay populated for older clients.
    expect(coverageOf(result, 'gazette')).toMatchObject({ state: 'partial' });
    expect(coverageOf(result, 'bill')).toMatchObject({ state: 'not-covered' });

    const bothConfigured = await feed({} as Env, 'termEn=housing&termFr=logement');
    for (const source of ['committee', 'committee-report', 'hansard', 'gazette', 'bill', 'funding', 'consultation']) {
      expect(coverageOf(bothConfigured, source)?.languages?.fr, source).toEqual(previewOffExpectedConfigured[source]);
    }

    const noTerms = await feed({} as Env, 'language=en');
    for (const item of noTerms.coverage) {
      expect(item.languages?.en, item.source).toEqual({ state: 'not-configured', reason: 'missing-language-terms' });
      expect(item.languages?.fr, item.source).toEqual({ state: 'not-configured', reason: 'missing-language-terms' });
    }
  });

  it('reports enabled previews without storage bindings as unavailable/storage-unavailable', async () => {
    const result = await feed({
      COMMITTEE_CORPUS_PREVIEW: 'on',
      HANSARD_PREVIEW: 'on',
      GAZETTE_PREVIEW: 'on',
      PARLIAMENT_CATALOGUE_PREVIEW: 'on',
      FUNDING_PREVIEW: 'on',
      CONSULTATIONS_PREVIEW: 'on',
    } as Env, 'termEn=housing&termFr=logement');
    for (const source of ['committee', 'committee-report', 'hansard', 'gazette', 'bill', 'funding', 'consultation']) {
      expect(coverageOf(result, source)?.languages, source).toEqual({
        en: { state: 'unavailable', reason: 'storage-unavailable' },
        fr: { state: 'unavailable', reason: 'storage-unavailable' },
      });
    }
    expect(coverageOf(result, 'publication')?.languages).toEqual({
      en: { state: 'not-connected', reason: 'staged-not-connected' },
      fr: { state: 'not-connected', reason: 'staged-not-connected' },
    });
    expect(coverageOf(result, 'evidence')?.languages).toEqual({
      en: { state: 'not-retained', reason: 'producer-language-not-reported' },
      fr: { state: 'not-retained', reason: 'producer-language-not-reported' },
    });
  });

  it('keeps connected committee and committee-report cells not-retained even when rows exist', async () => {
    const schema = readFileSync('preview/committees/migrations/0001_committee_preview.sql', 'utf8');
    const fixture = testD1({ schema });
    try {
      fixture.sqlite.exec(`
        INSERT INTO cc_records(session,id,language,kind,chamber,committee_id,title,url,status,metadata_json)
        VALUES ('45-1','house-hesc','en','committee','house','house-hesc','Housing committee','https://example.org/committee','indexed','{}'),
          ('45-1','house-hesc-study-1','en','study','house','house-hesc','Housing study','https://example.org/study','indexed','{}');
        INSERT INTO cc_passages VALUES ('45-1','en','house-hesc-study-1',0,'page 1','Housing supply study text',null,null);
        INSERT INTO cc_fts(rowid,session,language,document_id,position,text)
          SELECT rowid,session,language,document_id,position,text FROM cc_passages;
      `);
      const result = await feed({
        COMMITTEE_CORPUS_PREVIEW: 'on',
        COMMITTEE_DB: localD1(fixture.sqlite, { existingReadTransaction: true }),
      } as Env, 'termEn=housing&language=en');
      expect(result.records.some(record => record.source === 'committee')).toBe(true);
      // Legacy aggregate still reflects row presence; language cells never become checked/partial.
      expect(coverageOf(result, 'committee')?.state).toBe('partial');
      expect(coverageOf(result, 'committee')?.languages).toEqual({
        en: { state: 'not-retained', reason: 'producer-language-not-reported' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });
      expect(coverageOf(result, 'committee-report')?.languages).toEqual({
        en: { state: 'not-retained', reason: 'producer-language-not-reported' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });
    } finally { fixture.close(); }
  });

  it('keeps connected Hansard corpus cells not-retained/producer-language-not-reported', async () => {
    const fixture = testD1({ schema: `
      CREATE TABLE hansard_speeches (id TEXT PRIMARY KEY, speaker TEXT, sitting_date TEXT, excerpt TEXT, source_url TEXT);
      CREATE TABLE hansard_search (id TEXT, search_text_full TEXT);
    ` });
    try {
      fixture.sqlite.exec(`
        INSERT INTO hansard_speeches VALUES ('hansard:en:45-1-1:1','A Speaker','2026-11-20','Housing supply','https://example.org/h');
      `);
      const result = await feed({
        HANSARD_PREVIEW: 'on',
        HANSARD_DB: localD1(fixture.sqlite, { existingReadTransaction: true }),
      } as Env, 'termEn=housing&termFr=logement&language=en');
      expect(coverageOf(result, 'hansard')?.state).toBe('partial');
      expect(coverageOf(result, 'hansard')?.languages).toEqual({
        en: { state: 'not-retained', reason: 'producer-language-not-reported' },
        fr: { state: 'not-retained', reason: 'producer-language-not-reported' },
      });
    } finally { fixture.close(); }
  });
});
