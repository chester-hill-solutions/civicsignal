import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CONSULTATION_ATTRIBUTIONS, CONSULTATION_DATASET_URL, consultationFromRow, parseConsultationCsv, readConsultationDictionary } from '../src/corpora/consultations';
import { materializeConsultations } from '../src/corpora/consultations-materialize';
import { clearConsultationFeedCache } from '../src/routes/consultations-feed';
import { prepareWorkspaceFeed, WORKSPACE_FEED_PATH } from '../src/routes/workspace-feed';
import { materializeFunding } from '../scripts/materialize-funding';
import { localD1 } from '../scripts/lib/local-d1';
import { feedRecordSchema, feedResponseSchema } from '../src/web/policy-file-feed';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

const observedAt = '2026-11-24T12:00:00.000Z';
const csvText = readFileSync('test/fixtures/consultations/catalogue.csv', 'utf8');
const dictionaryJson: unknown = JSON.parse(readFileSync('test/fixtures/consultations/schema.json', 'utf8'));
const csvSha256 = createHash('sha256').update(csvText).digest('hex');
const schemaSha256 = createHash('sha256').update(JSON.stringify(dictionaryJson)).digest('hex');
const previewMigration = readFileSync('preview/consultations/migrations/0001_consultations.sql', 'utf8');
const stagingMigration = readFileSync('services/consultations/migrations/0001_consultations.sql', 'utf8');

type Fixture = ReturnType<typeof testD1> & {
  env: Env;
  revision: string;
  schemaKind: 'preview' | 'staging-view';
};

function previewFixture(): Fixture {
  const state = testD1({ schema: '' });
  const result = materializeConsultations(state.sqlite, {
    csvText, dictionaryJson, observedAt, csvSha256, schemaSha256,
  });
  return { ...state, env: { CONSULTATIONS_PREVIEW: 'on', CIVIC_DB: localD1(state.sqlite, { existingReadTransaction: true }) } as Env,
    revision: result.revision, schemaKind: 'preview' };
}

function stagingViewFixture(): Fixture {
  const state = testD1({ schema: stagingMigration });
  const revision = 'c'.repeat(64);
  const rows = parseConsultationCsv(csvText).rows;
  const dictionary = readConsultationDictionary(dictionaryJson);
  state.sqlite.prepare(`INSERT INTO consultations_catalogues
    (source, observed_at, revision, csv_sha256, schema_sha256, csv_source_json, schema_source_json, record_count)
    VALUES (?,?,?,?,?,?,?,?)`).run('canada', observedAt, revision, csvSha256, schemaSha256, '{}', '{}', rows.length);
  const insertItem = state.sqlite.prepare(`INSERT INTO consultation_items
    (id, published_hash, facts_json, search_en, search_fr, first_observed_at, revision, removed_at, last_seen_before_removal)
    VALUES (?,?,?,?,?,?,?,?,?)`);
  const insertRevision = state.sqlite.prepare(`INSERT INTO consultations_revisions
    (id, observed_at, revision, event, changed_fields_json, facts_json) VALUES (?,?,?,?,?,?)`);
  for (const row of rows) {
    const { facts, searchText } = consultationFromRow(row, dictionary, observedAt);
    const factsJson = JSON.stringify(facts);
    insertItem.run(facts.id, 'd'.repeat(64), factsJson, searchText.en, searchText.fr, observedAt, 1, null, null);
    insertRevision.run(facts.id, observedAt, 1, 'added', '[]', factsJson);
  }
  return { ...state, env: { CONSULTATIONS_PREVIEW: 'on', CIVIC_DB: localD1(state.sqlite, { existingReadTransaction: true }) } as Env,
    revision, schemaKind: 'staging-view' };
}

function fixture(kind: 'preview' | 'staging-view'): Fixture {
  return kind === 'preview' ? previewFixture() : stagingViewFixture();
}

async function feed(env: Env, query: string) {
  clearConsultationFeedCache();
  const prepare = prepareWorkspaceFeed(new URL('https://example.test' + WORKSPACE_FEED_PATH + '?' + query));
  if (!prepare) throw new Error('feed route did not match');
  return await prepare(env, 'workspace-a')() as {
    records: Array<{
      recordKey: string; source: string; kind: string; title: string; excerpt?: string;
      meta: Record<string, unknown> & { type: string; subtype?: string; body?: string; language?: string;
        officialUrl?: string; date?: string; dateISO?: string; deadline?: string; deadlineState?: string;
        deadlineDateISO?: string };
      consultation?: Record<string, unknown>;
      evidenceProof?: string; sourceKey?: string;
      matchReasons: string[]; reader: { contentState: string };
    }>;
    coverage: Array<{ source: string; state: string; note?: string;
      languages?: Partial<Record<'en' | 'fr', { state: string; reason?: string; coverageThrough?: string | null }>> }>;
    hiddenExclusionCount: number;
    checkedAt: string | null;
  };
}

function clearDates(target: Fixture, id: string) {
  if (target.schemaKind === 'preview') {
    target.sqlite.prepare(`UPDATE consultations_records
      SET start_date=NULL, end_date=NULL,
        facts_json=json_set(facts_json, '$.dates.start', null, '$.dates.end', null)
      WHERE id=?`).run(id);
  } else {
    target.sqlite.prepare(`UPDATE consultation_items
      SET facts_json=json_set(facts_json, '$.dates.start', null, '$.dates.end', null)
      WHERE id=?`).run(id);
  }
}

function setRecordId(target: Fixture, oldId: string, newId: string) {
  const table = target.schemaKind === 'preview' ? 'consultations_records' : 'consultation_items';
  target.sqlite.prepare(`UPDATE ${table}
    SET id=?, facts_json=json_set(facts_json, '$.id', ?) WHERE id=?`).run(newId, newId, oldId);
}

describe.each(['preview', 'staging-view'] as const)('workspace feed consultations adapter (%s schema)', (kind) => {
  it('maps metadata only with source title, issuer, status, dates, official URL and attribution', async () => {
    const target = fixture(kind);
    try {
      const result = await feed(target.env, 'termEn=phase%202&termFr=phase%202&language=fr');
      expect(result.records.map(record => record.recordKey)).toEqual([
        'consultation:esdc-edsc_C-1235757:en', 'consultation:esdc-edsc_C-1235757:fr',
      ]);
      const [english, french] = result.records;
      expect(english).toMatchObject({
        source: 'consultation', kind: 'consultation',
        title: 'Early Engagement on Phase 2 Digital Technologies Accessibility Regulations (Accessible Canada Act)',
        meta: {
          type: 'Consultation',
          subtype: 'Employment and Social Development Canada · Open – Accepting Input',
          language: 'en',
          officialUrl: 'https://www.canada.ca/en/employment-social-development/programs/accessible-canada/consultation-accessibility-regulations-information-communication-technologies-phase-two.html',
          date: '2026-10-27', dateISO: '2026-10-27',
          deadline: '2027-01-29', deadlineState: 'stated', deadlineDateISO: '2027-01-29',
        },
        matchReasons: ['term'], reader: { contentState: 'metadata-only' },
      });
      expect(english?.consultation).toEqual({
        id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757',
        language: 'en',
        title: 'Early Engagement on Phase 2 Digital Technologies Accessibility Regulations (Accessible Canada Act)',
        issuer: 'Employment and Social Development Canada', statusCode: 'O', status: 'Open – Accepting Input',
        startDate: '2026-10-27', endDate: '2027-01-29',
        officialUrl: 'https://www.canada.ca/en/employment-social-development/programs/accessible-canada/consultation-accessibility-regulations-information-communication-technologies-phase-two.html',
        sourceLinkKind: 'official', sourceLinkGap: false,
        observedAt, revision: 1, firstObservedAt: observedAt,
      });
      expect(Object.keys(english?.consultation ?? {}).sort()).toEqual([
        'endDate', 'firstObservedAt', 'id', 'issuer', 'language', 'observedAt', 'officialUrl', 'ownerOrg',
        'registrationNumber', 'revision', 'sourceLinkGap', 'sourceLinkKind', 'startDate', 'status', 'statusCode', 'title',
      ]);
      expect(french).toMatchObject({
        consultation: {
          id: 'esdc-edsc_C-1235757', ownerOrg: 'esdc-edsc', registrationNumber: 'C-1235757', language: 'fr',
          issuer: 'Emploi et Développement social Canada', statusCode: 'O', status: 'Ouverte – Avis acceptés',
          startDate: '2026-10-27', endDate: '2027-01-29', sourceLinkKind: 'official', sourceLinkGap: false,
          observedAt, revision: 1, firstObservedAt: observedAt,
        },
      });
      expect(english?.meta.body).toBe(CONSULTATION_ATTRIBUTIONS.en);
      expect(french?.meta.body).toBe(CONSULTATION_ATTRIBUTIONS.fr);
      expect(english?.evidenceProof).toBeUndefined();
      expect(english?.sourceKey).toBeUndefined();
      expect(french).toMatchObject({
        source: 'consultation', kind: 'consultation',
        title: 'Consultation préliminaire sur le règlement de la phase 2 relatif à l’accessibilité des technologies numériques (Loi canadienne sur l’accessibilité)',
        meta: {
          type: 'Consultation',
          subtype: 'Emploi et Développement social Canada · Ouverte – Avis acceptés',
          language: 'fr',
          officialUrl: 'https://www.canada.ca/fr/emploi-developpement-social/programmes/canada-accessible/consultation-reglements-accessibilite-technologies-information-communications-phase-deux.html',
          date: '2026-10-27', dateISO: '2026-10-27',
          deadline: '2027-01-29', deadlineState: 'stated', deadlineDateISO: '2027-01-29',
        },
        matchReasons: ['term'], reader: { contentState: 'metadata-only' },
      });
      expect(english?.meta.body).toContain('Source: Government of Canada Open Dialogue – Consultations catalogue');
      expect(english?.meta.body).toContain('Metadata only');
      expect(english?.meta.body).toContain('consult the official notice for full details');
      expect(english?.meta.body).toContain('Contains information licensed under the Open Government Licence – Canada.');
      expect(english?.meta.body).toContain('https://open.canada.ca/en/open-government-licence-canada');
      expect(english?.meta.body).toContain('https://open.canada.ca/data/en/dataset/7c03f039-3753-4093-af60-74b0f7b2385d');
      expect(english?.meta.body).toContain('not endorsed by the Government of Canada');
      expect(french?.meta.body).toContain('Source : Gouvernement du Canada, catalogue Dialogue ouvert – Consultations');
      for (const record of result.records) {
        expect(record.excerpt).toBeUndefined();
        expect(feedRecordSchema.safeParse(record).success).toBe(true);
      }
      expect(JSON.stringify(result.records)).not.toMatch(/Roundtable discussion|EN_MSC-Final-Report|reportUrl|report_available_online|facts_json/iu);
      expect(JSON.stringify(result.records)).not.toMatch(/"(?:description|rationale|audience|reportUrl|participationNotices|submissions|noticeText|excerpt)":/u);
    } finally { target.close(); }
  });

  it('validates strict metadata-only consultation rows in the feed schema and rejects forged or extra fields', async () => {
    const target = fixture(kind);
    try {
      const result = await feed(target.env, 'termEn=phase%202&language=en');
      const valid = result.records[0];
      if (!valid?.consultation) throw new Error('Expected consultation metadata.');
      expect(feedRecordSchema.safeParse(valid).success).toBe(true);
      const base = valid.consultation;
      const rejected: Array<Partial<typeof valid> | Record<string, unknown>> = [
        { ...valid, consultation: { ...base, description: 'Description text' } },
        { ...valid, consultation: { ...base, rationale: 'Rationale text' } },
        { ...valid, consultation: { ...base, audience: 'Audience text' } },
        { ...valid, consultation: { ...base, reportUrl: 'https://example.test/report.pdf' } },
        { ...valid, consultation: { ...base, participationNotices: [] } },
        { ...valid, consultation: { ...base, submissions: [] } },
        { ...valid, consultation: { ...base, body: 'Body text' } },
        { ...valid, consultation: { ...base, sourceLinkGap: true } },
        { ...valid, consultation: { ...base, sourceLinkKind: 'missing' } },
        { ...valid, source: 'funding' },
        { ...valid, kind: 'funding' },
        { ...valid, meta: { ...valid.meta, language: 'fr' } },
        { ...valid, title: 'Forged title' },
        { ...valid, meta: { ...valid.meta, officialUrl: 'https://example.test/forged' } },
        { ...valid, meta: { ...valid.meta, date: '2026-10-28' } },
        { ...valid, meta: { ...valid.meta, dateISO: '2026-10-28' } },
        { ...valid, meta: { ...valid.meta, deadline: '2027-01-30' } },
        { ...valid, meta: { ...valid.meta, body: 'Forged attribution' } },
        { ...valid, recordKey: 'consultation:esdc-edsc_C-1235757:fr' },
        { ...valid, recordKey: 'consultation:forged:en' },
        { ...valid, excerpt: 'Forged excerpt' },
        { ...valid, reader: { path: '', contentState: 'excerpt' } },
      ];
      for (const invalid of rejected) {
        expect(feedRecordSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
      }
      // The proof schema supports the fixed portal dataset fallback with a visible gap flag.
      const fallback = {
        ...valid,
        meta: { ...valid.meta, officialUrl: CONSULTATION_DATASET_URL },
        consultation: { ...base, officialUrl: CONSULTATION_DATASET_URL, sourceLinkKind: 'missing', sourceLinkGap: true },
      };
      expect(feedRecordSchema.safeParse(fallback).success).toBe(true);
    } finally { target.close(); }
  });

  it('matches metadata only, never descriptions, and applies language-scoped exclusions', async () => {
    const target = fixture(kind);
    try {
      const descriptionOnly = await feed(target.env, 'termEn=Roundtable&language=en');
      expect(descriptionOnly.records).toEqual([]);
      expect(descriptionOnly.coverage.find(item => item.source === 'consultation')).toMatchObject({ state: 'partial' });
      expect(descriptionOnly.coverage.find(item => item.source === 'consultation')?.note)
        .toContain('No exact-term matches in the checked metadata.');

      const titleMatch = await feed(target.env, 'termEn=artificial&language=en');
      expect(titleMatch.records.map(record => record.recordKey)).toEqual(['consultation:ic_C-0058:en']);
      expect(JSON.stringify(titleMatch.records))
        .not.toMatch(/Roundtable discussion|EN_MSC-Final-Report|reportUrl|report_available_online|facts_json/iu);

      const excluded = await feed(target.env, 'termEn=artificial&exclusionsEn=artificial&language=en');
      expect(excluded.records).toEqual([]);
      expect(excluded.hiddenExclusionCount).toBe(1);

      const frenchKept = await feed(target.env, 'termEn=artificial&termFr=intelligence&exclusionsEn=artificial&language=en');
      expect(frenchKept.records.map(record => record.recordKey)).toEqual(['consultation:ic_C-0058:fr']);
      expect(frenchKept.hiddenExclusionCount).toBe(1);
      expect(frenchKept.records[0]?.meta.language).toBe('fr');
    } finally { target.close(); }
  });

  it('reports exact catalogue coverage with observedAt, revision, counts and gaps', async () => {
    const target = fixture(kind);
    try {
      const result = await feed(target.env, 'termEn=phase%202&language=en');
      expect(result.records.map(record => record.recordKey)).toEqual(['consultation:esdc-edsc_C-1235757:en']);
      expect(result.checkedAt).toEqual(expect.any(String));
      const coverage = result.coverage.find(item => item.source === 'consultation');
      expect(coverage?.state).toBe('partial');
      expect(coverage?.languages).toEqual({
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-24' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });
      expect(feedResponseSchema.safeParse(result).success).toBe(true);
      const both = await feed(target.env, 'termEn=phase%202&termFr=phase%202&language=fr');
      expect(both.coverage.find(item => item.source === 'consultation')?.languages).toEqual({
        en: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-24' },
        fr: { state: 'partial', reason: 'metadata-only-gaps', coverageThrough: '2026-11-24' },
      });
      expect(coverage?.note).toContain('Retained Open Dialogue federal consultations catalogue, bounded exact-term search of metadata only; no completeness claim.');
      expect(coverage?.note).toContain('observed 2026-11-24T12:00:00.000Z');
      expect(coverage?.note).toContain(`revision ${target.revision}`);
      expect(coverage?.note).toContain('9 current records at observation (1 open, 1 planned, 7 closed, 0 unknown; status codes C 6, O 2, P 1)');
      expect(coverage?.note).toContain('0 removed; 0 stale; 9 revisions recorded.');
      expect(coverage?.note).toContain('0 missing FR title; 1 missing FR description (not emitted)');
      expect(coverage?.note).toContain('EN profile links 7 official, 1 wrapped, 0 missing, 1 unparsable');
      expect(coverage?.note).toContain('3 with published report link (reports not emitted)');
      expect(coverage?.note).toContain('descriptions, submissions, outcome reports, participation notices and inferred deadlines are not included');
    } finally { target.close(); }
  });

  it('emits dates only when present and prefers no inferred deadline', async () => {
    const target = fixture(kind);
    try {
      clearDates(target, 'ic_C-0058');
      const result = await feed(target.env, 'termEn=artificial&language=en');
      const record = result.records[0];
      if (!record) throw new Error('Expected the undated consultation.');
      expect(record.meta).not.toHaveProperty('date');
      expect(record.meta).not.toHaveProperty('dateISO');
      expect(record.meta).not.toHaveProperty('deadline');
      expect(record.meta).not.toHaveProperty('deadlineAt');
      expect(record.meta).not.toHaveProperty('deadlineDateISO');
      expect(record.meta).not.toHaveProperty('deadlineState');
      expect(feedRecordSchema.safeParse(record).success).toBe(true);
    } finally { target.close(); }
  });

  it('skips wrapped, unparsable and non-HTTPS profile links and reports them as gaps', async () => {
    const target = fixture(kind);
    try {
      const wrapped = await feed(target.env, 'termEn=Open%20Doors&language=en');
      expect(wrapped.records).toEqual([]);
      expect(wrapped.coverage.find(item => item.source === 'consultation'))
        .toMatchObject({ state: 'partial' });
      expect(wrapped.coverage.find(item => item.source === 'consultation')?.note)
        .toContain('1 matched edition(s) lacked a source-stated title, issuer/status or HTTPS official profile link and were skipped.');

      const unparsable = await feed(target.env, 'termEn=fertilizer&language=en');
      expect(unparsable.records).toEqual([]);
      expect(unparsable.coverage.find(item => item.source === 'consultation')?.note)
        .toContain('1 matched edition(s) lacked');

      const http = await feed(target.env, 'termEn=homelessness&language=en');
      expect(http.records).toEqual([]);
      expect(http.coverage.find(item => item.source === 'consultation')?.note)
        .toContain('1 matched edition(s) lacked');
    } finally { target.close(); }
  });

  it('keeps long consultation identifiers within the feed record-key limit', async () => {
    const target = fixture(kind);
    try {
      const longId = 'esdc-' + 'x'.repeat(290) + '_C-1235757';
      setRecordId(target, 'esdc-edsc_C-1235757', longId);
      const result = await feed(target.env, 'termEn=phase%202&language=en');
      expect(result.records).toHaveLength(1);
      const key = result.records[0]?.recordKey ?? '';
      expect(key.length).toBeLessThanOrEqual(300);
      expect(key.startsWith('consultation:')).toBe(true);
      expect(feedRecordSchema.safeParse(result.records[0]).success).toBe(true);
    } finally { target.close(); }
  });
});

describe('workspace feed consultations states and allocation', () => {
  it('reports disabled, unavailable, empty, no-inventory and no-term states honestly', async () => {
    const target = previewFixture();
    const missing = testD1({ schema: '' });
    const emptySchema = testD1({ schema: previewMigration });
    const zeroRecords = testD1({ schema: previewMigration });
    try {
      const disabled = await feed({ ...target.env, CONSULTATIONS_PREVIEW: 'off' } as Env, 'termEn=accessibility');
      expect(disabled.records).toEqual([]);
      expect(disabled.checkedAt).toBeNull();
      expect(disabled.coverage.find(item => item.source === 'consultation')).toMatchObject({
        state: 'not-covered', note: expect.stringContaining('disabled'),
        languages: {
          en: { state: 'not-connected', reason: 'preview-disabled' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });

      const noStorage = await feed({ CONSULTATIONS_PREVIEW: 'on' } as Env, 'termEn=accessibility');
      expect(noStorage.records).toEqual([]);
      expect(noStorage.coverage.find(item => item.source === 'consultation')).toMatchObject({
        state: 'unavailable', note: expect.stringContaining('storage is unavailable'),
        languages: {
          en: { state: 'unavailable', reason: 'storage-unavailable' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });

      const noTerm = await feed(target.env, 'language=en');
      expect(noTerm.records).toEqual([]);
      expect(noTerm.checkedAt).toBeNull();
      expect(noTerm.coverage.find(item => item.source === 'consultation')).toMatchObject({
        state: 'not-covered', note: expect.stringContaining('no watch term supplied'),
        languages: {
          en: { state: 'not-configured', reason: 'missing-language-terms' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });

      const missingTables = await feed({
        CONSULTATIONS_PREVIEW: 'on', CIVIC_DB: localD1(missing.sqlite, { existingReadTransaction: true }),
      } as Env, 'termEn=accessibility');
      expect(missingTables.records).toEqual([]);
      expect(missingTables.checkedAt).toBeNull();
      expect(missingTables.coverage.find(item => item.source === 'consultation')).toMatchObject({
        state: 'unavailable', note: expect.stringContaining('retained snapshot could not be read'),
        languages: {
          en: { state: 'failed', reason: 'failed-attempt' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });

      const noInventory = await feed({
        CONSULTATIONS_PREVIEW: 'on', CIVIC_DB: localD1(emptySchema.sqlite, { existingReadTransaction: true }),
      } as Env, 'termEn=accessibility');
      expect(noInventory.records).toEqual([]);
      expect(noInventory.checkedAt).toBeNull();
      expect(noInventory.coverage.find(item => item.source === 'consultation')).toMatchObject({
        state: 'not-covered', note: expect.stringContaining('no retained catalogue inventory'),
        languages: {
          en: { state: 'not-retained', reason: 'no-retained-inventory' },
          fr: { state: 'not-configured', reason: 'missing-language-terms' },
        },
      });

      zeroRecords.sqlite.prepare(`INSERT INTO consultations_catalogues
        VALUES ('canada', ?, ?, ?, ?, '{}', '{}')`).run(observedAt, 'e'.repeat(64), csvSha256, schemaSha256);
      const empty = await feed({
        CONSULTATIONS_PREVIEW: 'on', CIVIC_DB: localD1(zeroRecords.sqlite, { existingReadTransaction: true }),
      } as Env, 'termEn=accessibility');
      expect(empty.records).toEqual([]);
      expect(empty.checkedAt).toBeNull();
      const emptyCoverage = empty.coverage.find(item => item.source === 'consultation');
      expect(emptyCoverage?.state).toBe('not-covered');
      expect(emptyCoverage?.note).toContain('0 current records at observation');
      expect(emptyCoverage?.note).toContain('The retained catalogue contains no current consultation records.');
      expect(emptyCoverage?.languages).toEqual({
        en: { state: 'not-retained', reason: 'no-retained-inventory' },
        fr: { state: 'not-configured', reason: 'missing-language-terms' },
      });
    } finally { target.close(); missing.close(); emptySchema.close(); zeroRecords.close(); }
  });

  it('allocates bounded feed rows across consultations and funding without exceeding the limit', async () => {
    const target = previewFixture();
    try {
      const indexes = {
        en: 'https://nserc-crsng.canada.ca/en/funding/funding-opportunity',
        fr: 'https://nserc-crsng.canada.ca/fr/financement/possibilite-de-financement',
      };
      materializeFunding(target.sqlite, {
        source: 'nserc', observedAt: '2026-12-17T15:15:26Z', indexes, gaps: [],
        records: (['en', 'fr'] as const).map(language => ({
          id: 'nserc-accessibility', language,
          title: language === 'en' ? 'Accessibility funding' : 'Financement de l’accessibilité',
          url: language === 'en' ? 'https://nserc-crsng.canada.ca/en/funding-opportunity/accessibility'
            : 'https://nserc-crsng.canada.ca/fr/possibilite-de-financement/accessibilite',
          status: 'open' as const, statusText: language === 'en' ? 'Open' : 'Ouvert',
          availability: 'published' as const,
          sections: [{ field: 'deadline' as const, heading: language === 'en' ? 'Deadline' : 'Échéance',
            text: language === 'en' ? 'Official deadline wording.' : 'Modalités officielles.',
            url: language === 'en' ? 'https://nserc-crsng.canada.ca/en/funding-opportunity/accessibility'
              : 'https://nserc-crsng.canada.ca/fr/possibilite-de-financement/accessibilite' }],
        })),
      });
      const env = { ...target.env, FUNDING_PREVIEW: 'on' } as Env;
      const result = await feed(env, 'termEn=accessibility&language=en&limit=2');
      expect(result.records).toHaveLength(2);
      expect(new Set(result.records.map(record => record.source))).toEqual(new Set(['funding', 'consultation']));
      expect(result.records.every(record => feedRecordSchema.safeParse(record).success)).toBe(true);
      const fundingRow = result.records.find(record => record.source === 'funding');
      expect(fundingRow).toBeDefined();
      expect(fundingRow?.consultation).toBeUndefined();
      expect(fundingRow?.evidenceProof).toBeUndefined();
      expect(fundingRow?.sourceKey).toBeUndefined();
      expect(fundingRow?.reader.contentState).toBe('metadata-only');
      expect(JSON.stringify(fundingRow)).not.toMatch(/Roundtable|SECRET|Official deadline wording|Modalités officielles/u);
      const consultationRow = result.records.find(record => record.source === 'consultation');
      expect(consultationRow?.consultation).toMatchObject({ id: 'esdc-edsc_C-1235757', language: 'en' });
      expect(consultationRow?.evidenceProof).toBeUndefined();
      expect(consultationRow?.sourceKey).toBeUndefined();
    } finally { target.close(); }
  });
});
