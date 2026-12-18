import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepareWorkspaceFeed, WORKSPACE_FEED_PATH } from '../src/routes/workspace-feed';
import { feedRecordSchema, feedResponseSchema } from '../src/web/policy-file-feed';
import { materializeFunding } from '../scripts/materialize-funding';
import { localD1 } from '../scripts/lib/local-d1';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

const nsercIndexes = { en: 'https://nserc-crsng.canada.ca/en/funding/funding-opportunity', fr: 'https://nserc-crsng.canada.ca/fr/financement/possibilite-de-financement' };
const esdcIndexes = { en: 'https://www.canada.ca/en/employment-social-development/services/funding/programs.html', fr: 'https://www.canada.ca/fr/emploi-developpement-social/services/financement/programmes.html' };

const nsercSection = (language: 'en' | 'fr', marker: string) => ({
  field: 'eligibility' as const, heading: language === 'fr' ? 'Admissibilité' : 'Eligibility',
  text: `${marker} — official program terms are not redistributed here. Applications close March 1, 2027.`,
  url: `https://nserc-crsng.canada.ca/${language}/funding-opportunity/applied-research`,
});
const esdcSection = (language: 'en' | 'fr', marker: string) => ({
  field: 'deadline' as const, heading: language === 'fr' ? 'Échéance' : 'Deadline',
  text: `${marker} — official deadline wording is not redistributed here.`,
  url: `https://www.canada.ca/${language}/employment-social-development/services/funding/skills-success.html`,
});

const nsercRecord = (language: 'en' | 'fr') => ({
  id: 'nserc-applied-research',
  language,
  title: language === 'en' ? 'Applied Research and Development grants' : 'Subventions de recherche et développement appliquée',
  url: language === 'en' ? 'https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants'
    : 'https://nserc-crsng.canada.ca/fr/possibilite-de-financement/subventions-de-recherche-et-developpement-appliquee',
  status: 'open' as const,
  statusText: language === 'en' ? 'Open' : 'Ouvert',
  availability: 'published' as const,
  sections: [nsercSection(language, 'SECRET_TERMS_MARKER_NSERC')],
});
const esdcRecords = (language: 'en' | 'fr') => [
  {
    id: 'esdc-skills-success', language,
    title: language === 'en' ? 'Skills for Success' : 'Compétences pour réussir',
    url: language === 'en' ? 'https://www.canada.ca/en/employment-social-development/services/funding/skills-success.html'
      : 'https://www.canada.ca/fr/emploi-developpement-social/services/financement/competences-reussir.html',
    status: 'closed' as const,
    statusText: language === 'en' ? 'Not accepting applications' : "N'accepte pas de demandes",
    availability: 'metadata-only' as const,
    sections: [esdcSection(language, 'SECRET_TERMS_MARKER_ESDC')],
  },
  {
    id: 'esdc-opportunity-fund', language,
    title: language === 'en' ? 'Opportunities Fund' : 'Fonds d’intégration',
    url: language === 'en' ? 'https://www.canada.ca/en/employment-social-development/services/funding/opportunity-fund.html'
      : 'https://www.canada.ca/fr/emploi-developpement-social/services/financement/fonds-integration.html',
    status: 'open' as const,
    statusText: language === 'en' ? 'Accepting applications' : 'Accepte les demandes',
    availability: 'published' as const,
    sections: [esdcSection(language, 'SECRET_TERMS_MARKER_ESDC')],
  },
  {
    id: 'esdc-status-unknown', language,
    title: language === 'en' ? 'Status unknown program' : 'Programme au statut inconnu',
    url: language === 'en' ? 'https://www.canada.ca/en/employment-social-development/services/funding/status-unknown.html'
      : 'https://www.canada.ca/fr/emploi-developpement-social/services/financement/statut-inconnu.html',
    status: 'unknown' as const,
    statusText: null, availability: 'metadata-only' as const,
    sections: [esdcSection(language, 'SECRET_TERMS_MARKER_ESDC')],
  },
];

const nsercInventory = {
  source: 'nserc', observedAt: '2026-12-17T15:15:26Z', indexes: nsercIndexes,
  records: (['en', 'fr'] as const).map(nsercRecord), gaps: [],
};
const esdcInventory = {
  source: 'esdc', observedAt: '2026-12-16T15:15:26Z', indexes: esdcIndexes,
  records: (['en', 'fr'] as const).flatMap(esdcRecords),
  gaps: [{ language: 'en' as const, id: null, url: esdcIndexes.en, reason: 'Publisher index gap fixture.' }],
};

function fundingFixture(options: { nserc?: boolean; esdc?: boolean } = {}) {
  const fixture = testD1({ schema: '' });
  if (options.nserc !== false) materializeFunding(fixture.sqlite, nsercInventory);
  if (options.esdc !== false) materializeFunding(fixture.sqlite, esdcInventory);
  return fixture;
}

async function feed(env: Env, query: string) {
  const prepare = prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?' + query));
  if (!prepare) throw new Error('feed route did not match');
  return await prepare(env, 'workspace-a')() as {
    records: Array<{
      recordKey: string; source: string; kind: string; title: string; excerpt?: string;
      meta: Record<string, unknown> & { type: string; subtype?: string; body?: string; language?: string; officialUrl?: string };
      matchReasons: string[]; reader: { contentState: string };
    }>;
    coverage: Array<{ source: string; state: string; note?: string;
      languages?: Partial<Record<'en' | 'fr', { state: string; reason?: string; coverageThrough?: string | null }>> }>;
    hiddenExclusionCount: number;
    checkedAt: string | null;
  };
}

function envFor(fixture: ReturnType<typeof testD1>, enabled = true): Env {
  return { FUNDING_PREVIEW: enabled ? 'on' : 'off', FUNDING_DB: localD1(fixture.sqlite, { existingReadTransaction: true }) } as Env;
}

function failingFundingLanguageDb(db: D1Database, failing: 'en' | 'fr'): D1Database {
  class Wrapped {
    constructor(readonly query: string, readonly values: readonly unknown[]) {}
    bind(...values: unknown[]) { return new Wrapped(this.query, values); }
    fails() { return this.query.includes('FROM funding_editions AS f') && this.values.includes(failing); }
    all() {
      if (this.fails()) return Promise.reject(new Error('simulated funding language failure'));
      return db.prepare(this.query).bind(...(this.values as (string | number)[])).all();
    }
    first(column?: string) {
      if (this.fails()) return Promise.reject(new Error('simulated funding language failure'));
      const statement = db.prepare(this.query).bind(...(this.values as (string | number)[]));
      return column === undefined ? statement.first() : statement.first(column);
    }
    run() {
      if (this.fails()) return Promise.reject(new Error('simulated funding language failure'));
      return db.prepare(this.query).bind(...(this.values as (string | number)[])).run();
    }
  }
  return {
    prepare: (query: string) => new Wrapped(query, []),
    batch: async (statements: unknown[]) => {
      const wrapped = statements as Wrapped[];
      if (wrapped.some(statement => statement instanceof Wrapped && statement.fails())) {
        throw new Error('simulated funding language failure');
      }
      return db.batch(wrapped.map(statement =>
        db.prepare(statement.query).bind(...(statement.values as (string | number)[]))));
    },
  } as unknown as D1Database;
}

describe('workspace feed retained funding catalogue', () => {
  it('maps metadata only with issuer, source status, official URL and attribution; no terms or deadlines leak', async () => {
    const fixture = fundingFixture();
    try {
      const result = await feed(envFor(fixture), 'termEn=applied&termFr=recherche&language=fr');
      expect(result.records.map(record => record.recordKey)).toEqual([
        'funding:nserc-applied-research:en', 'funding:nserc-applied-research:fr',
      ]);
      const [english, french] = result.records;
      expect(english).toMatchObject({
        source: 'funding', kind: 'funding', title: 'Applied Research and Development grants',
        meta: { type: 'Funding opportunity', subtype: 'NSERC · Open', language: 'en',
          officialUrl: 'https://nserc-crsng.canada.ca/en/funding-opportunity/applied-research-and-development-grants' },
        matchReasons: ['term'], reader: { contentState: 'metadata-only' },
      });
      expect(french).toMatchObject({
        source: 'funding', kind: 'funding', title: 'Subventions de recherche et développement appliquée',
        meta: { type: 'Possibilité de financement', subtype: 'CRSNG · Ouvert', language: 'fr',
          officialUrl: 'https://nserc-crsng.canada.ca/fr/possibilite-de-financement/subventions-de-recherche-et-developpement-appliquee' },
        matchReasons: ['term'], reader: { contentState: 'metadata-only' },
      });
      expect(english?.meta.body).toContain('Source: Natural Sciences and Engineering Research Council of Canada (NSERC)');
      expect(french?.meta.body).toContain('Source : Conseil de recherches en sciences naturelles et en génie du Canada (CRSNG)');
      expect(english?.meta.body).toContain('Canada.ca Terms and conditions');
      expect(english?.meta.body).toContain('https://www.canada.ca/en/transparency/terms.html');
      expect(english?.meta.body).toContain('Non-commercial use only');
      expect(english?.meta.body).toContain('not the official version');
      expect(english?.meta.body).not.toContain('Open Government Licence');
      for (const record of result.records) {
        expect(record.excerpt).toBeUndefined();
        expect(record).not.toHaveProperty('consultation');
        expect(record).not.toHaveProperty('evidenceProof');
        expect(record).not.toHaveProperty('sourceKey');
        expect(record.meta).not.toHaveProperty('deadline');
        expect(record.meta).not.toHaveProperty('deadlineAt');
        expect(record.meta).not.toHaveProperty('deadlineDateISO');
        expect(record.meta).not.toHaveProperty('deadlineState');
        expect(feedRecordSchema.safeParse(record).success).toBe(true);
      }
      expect(JSON.stringify(result.records)).not.toMatch(/SECRET_TERMS_MARKER|March 1, 2027|sections_json|Admissibilité|Eligibility/u);
      expect(JSON.stringify(result.records)).not.toMatch(/"(?:consultation|evidenceProof|sourceKey)":/u);
      expect(result.coverage.find(item => item.source === 'funding')?.languages).toEqual({
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
        fr: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
      });
    } finally { fixture.close(); }
  });

  it('reports exact per-source coverage and does not claim completeness', async () => {
    const fixture = fundingFixture();
    try {
      const result = await feed(envFor(fixture), 'termEn=skills&language=en');
      expect(result.records.map(record => record.recordKey)).toEqual(['funding:esdc-skills-success:en']);
      const record = result.records[0];
      if (!record) throw new Error('Expected a funding record');
      expect(record.meta).toMatchObject({ subtype: 'ESDC · Not accepting applications', language: 'en' });
      expect(record.reader.contentState).toBe('metadata-only');
      const coverage = result.coverage.find(item => item.source === 'funding');
      expect(coverage?.state).toBe('partial');
      expect(coverage?.note).toContain('Retained NSERC and ESDC funding catalogues, bounded exact-term search of metadata only; no completeness claim.');
      expect(coverage?.note).toContain('NSERC: retained catalogue observed 2026-12-17; EN 1 editions (1 published, 0 metadata-only, 0 recorded gaps); FR 1 editions (1 published, 0 metadata-only, 0 recorded gaps).');
      expect(coverage?.note).toContain('ESDC: retained catalogue observed 2026-12-16; EN 3 editions (1 published, 2 metadata-only, 1 recorded gaps); FR 3 editions (1 published, 2 metadata-only, 0 recorded gaps).');
      expect(coverage?.note).toContain('program terms, excerpts, award or recipient data and structured deadlines are not included');
      expect(result.checkedAt).toEqual(expect.any(String));
      expect(coverage?.languages).toEqual({
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });
      expect(feedResponseSchema.safeParse(result).success).toBe(true);
    } finally { fixture.close(); }
  });

  it('uses source-stated status wording, falls back truthfully for unknown, and keeps exclusions language-scoped', async () => {
    const fixture = fundingFixture();
    try {
      const unknown = await feed(envFor(fixture), 'termEn=unknown&language=en');
      expect(unknown.records.find(record => record.title === 'Status unknown program')?.meta.subtype)
        .toBe('ESDC · Status not stated');

      const excluded = await feed(envFor(fixture), 'termEn=applied&exclusionsEn=applied&language=en');
      expect(excluded.records).toEqual([]);
      expect(excluded.hiddenExclusionCount).toBeGreaterThan(0);
      expect(excluded.coverage.find(item => item.source === 'funding')?.note).toContain('No exact-term matches in the checked metadata.');

      const french = await feed(envFor(fixture), 'termFr=recherche&language=en');
      expect(french.records.map(record => record.meta.language)).toEqual(['fr']);
      expect(french.records[0]?.meta.officialUrl).toContain('/fr/');
      expect(french.coverage.find(item => item.source === 'funding')?.languages).toEqual({
        en: { state: 'not-configured', reason: 'missing-language-terms' },
        fr: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
      });

      const noTerm = await feed(envFor(fixture), 'language=en');
      expect(noTerm.records).toEqual([]);
      expect(noTerm.checkedAt).toBeNull();
      expect(noTerm.coverage.find(item => item.source === 'funding')).toMatchObject({
        state: 'not-covered', note: expect.stringContaining('no watch term supplied'),
        languages: {
          en: { state: 'not-configured', reason: 'missing-language-terms' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });
    } finally { fixture.close(); }
  });

  it('reports disabled, missing-table, empty and single-source states honestly', async () => {
    const fixture = fundingFixture();
    const empty = testD1({ schema: readFileSync('preview/funding/migrations/0001_funding.sql', 'utf8') });
    const missing = testD1({ schema: '' });
    const partial = fundingFixture({ esdc: false });
    try {
      const disabled = await feed(envFor(fixture, false), 'termEn=applied');
      expect(disabled.records).toEqual([]);
      expect(disabled.checkedAt).toBeNull();
      expect(disabled.coverage.find(item => item.source === 'funding')).toMatchObject({
        state: 'not-covered', note: expect.stringContaining('disabled'),
        languages: {
          en: { state: 'not-connected', reason: 'preview-disabled' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });

      const noStorage = await feed({ FUNDING_PREVIEW: 'on' } as Env, 'termEn=applied&termFr=recherche');
      expect(noStorage.coverage.find(item => item.source === 'funding')).toMatchObject({
        state: 'unavailable',
        languages: {
          en: { state: 'unavailable', reason: 'storage-unavailable' },
          fr: { state: 'unavailable', reason: 'storage-unavailable' },
        },
      });

      const unavailable = await feed(envFor(missing), 'termEn=applied');
      expect(unavailable.records).toEqual([]);
      expect(unavailable.checkedAt).toBeNull();
      const unavailableCoverage = unavailable.coverage.find(item => item.source === 'funding');
      expect(unavailableCoverage?.state).toBe('unavailable');
      expect(unavailableCoverage?.note).toContain('NSERC: retained snapshot could not be read.');
      expect(unavailableCoverage?.note).toContain('ESDC: retained snapshot could not be read.');
      expect(unavailableCoverage?.note).toContain('No retained funding catalogue snapshot was searched for this request.');
      expect(unavailableCoverage?.languages).toEqual({
        en: { state: 'failed', reason: 'failed-attempt' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });

      const noInventory = await feed(envFor(empty), 'termEn=applied');
      expect(noInventory.records).toEqual([]);
      expect(noInventory.checkedAt).toBeNull();
      const emptyCoverage = noInventory.coverage.find(item => item.source === 'funding');
      expect(emptyCoverage?.state).toBe('not-covered');
      expect(emptyCoverage?.note).toContain('NSERC: no retained inventory.');
      expect(emptyCoverage?.note).toContain('ESDC: no retained inventory.');
      expect(emptyCoverage?.languages).toEqual({
        en: { state: 'not-retained', reason: 'no-retained-inventory' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });

      const nsercOnly = await feed(envFor(partial), 'termEn=applied&language=en');
      expect(nsercOnly.records.map(record => record.recordKey)).toEqual(['funding:nserc-applied-research:en']);
      const partialCoverage = nsercOnly.coverage.find(item => item.source === 'funding');
      expect(partialCoverage?.state).toBe('partial');
      expect(partialCoverage?.note).toContain('NSERC: retained catalogue observed 2026-12-17');
      expect(partialCoverage?.note).toContain('ESDC: no retained inventory.');
      expect(partialCoverage?.note).not.toContain('ESDC: retained catalogue observed');
      expect(partialCoverage?.languages).toEqual({
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });
    } finally {
      fixture.close(); empty.close(); missing.close(); partial.close();
    }
  });

  it('isolates a failing language cell from the other language', async () => {
    const fixture = fundingFixture();
    try {
      const db = failingFundingLanguageDb(
        localD1(fixture.sqlite, { existingReadTransaction: true }), 'fr');
      const result = await feed({ FUNDING_PREVIEW: 'on', FUNDING_DB: db } as Env,
        'termEn=applied&termFr=recherche&language=en');
      expect(result.records.map(record => record.recordKey)).toContain('funding:nserc-applied-research:en');
      expect(result.records.every(record => record.meta.language === 'en')).toBe(true);
      const coverage = result.coverage.find(item => item.source === 'funding');
      expect(coverage).toMatchObject({ state: 'partial' });
      expect(coverage?.note).toContain('retained snapshot could not be read');
      expect(coverage?.languages).toEqual({
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-12-17' },
        fr: { state: 'failed', reason: 'failed-attempt' },
      });
      expect(feedResponseSchema.safeParse(result).success).toBe(true);
    } finally { fixture.close(); }
  });

  it('keeps long funding identifiers within the feed record-key limit', async () => {
    const fixture = testD1({ schema: '' });
    const longId = 'esdc-' + 'x'.repeat(295);
    const longInventory = {
      source: 'esdc', observedAt: '2026-12-16T15:15:26Z', indexes: esdcIndexes,
      records: (['en', 'fr'] as const).map(language => ({
        id: longId, language, title: 'Long identifier funding grant',
        url: 'https://www.canada.ca/en/employment-social-development/services/funding/long.html',
        status: 'open' as const, statusText: 'Open', availability: 'published' as const,
        sections: [esdcSection(language, 'SECRET_TERMS_MARKER_ESDC')],
      })), gaps: [],
    };
    try {
      materializeFunding(fixture.sqlite, longInventory);
      const result = await feed(envFor(fixture), 'termEn=long&language=en');
      expect(result.records).toHaveLength(1);
      expect(result.records[0]?.recordKey.length).toBeLessThanOrEqual(300);
      expect(result.records[0]?.recordKey.startsWith('funding:')).toBe(true);
      expect(feedRecordSchema.safeParse(result.records[0]).success).toBe(true);
    } finally { fixture.close(); }
  });
});
