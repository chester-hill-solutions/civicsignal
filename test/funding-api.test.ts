import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { FundingInventory, FundingSearchResponse, FundingCatalogueCoverage, FundingLookupResponse, FundingVersionsResponse } from '../src/corpora/funding';
import { prepareFunding } from '../src/routes/funding';
import { normalizeForSearch } from '../src/text';
import type { Env } from '../src/types';
import { testD1 } from './helpers/d1';

const schema = readFileSync(new URL('../preview/funding/migrations/0001_funding.sql', import.meta.url), 'utf8');
const revision = 'r1';
const indexes = { en: 'https://example.test/en', fr: 'https://example.test/fr' };
const sectionMarker = 'SECRET_SECTION_TERMS_MARKER';
const section = (language: 'en' | 'fr') => ({ field: 'eligibility', heading: 'Eligibility',
  text: `${sectionMarker} ${'Canadian researchers may apply. '.repeat(20)}L’équipement scientifique est admissible.`,
  url: `https://example.test/${language}/program#eligibility` });
const edition = (id: string, language: 'en' | 'fr', availability: 'published' | 'metadata-only' = 'published') => ({
  id, language, title: id.endsWith('alpha') ? 'Alpha Research Grant' : 'Beta Fellowship',
  url: `https://example.test/${language}/${id}`, status: 'open', statusText: 'Applications are open',
  availability, sections: [section(language)],
});

function fixture() {
  const state = testD1({ schema });
  const inventory = { source: 'nserc', observedAt: '2026-11-20T12:00:00.000Z', indexes, records: [
    edition('nserc-alpha', 'en'), edition('nserc-alpha', 'fr'), edition('nserc-beta', 'en', 'metadata-only'),
  ], gaps: [{ language: 'fr' as const, id: null, url: indexes.fr, reason: 'Source index unavailable.' }] };
  expect(FundingInventory.parse(inventory).records).toHaveLength(3);
  state.sqlite.prepare('INSERT INTO funding_catalogues VALUES (?,?,?,?,?)').run('nserc', inventory.observedAt, revision, JSON.stringify(indexes), JSON.stringify(inventory.gaps));
  for (const record of inventory.records) state.sqlite.prepare(`INSERT INTO funding_editions
    (source,id,language,revision,title,url,status,status_text,availability,sections_json,search_text) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    .run('nserc', record.id, record.language, revision, record.title, record.url, record.status,
      record.statusText, record.availability, JSON.stringify(record.sections),
      `${record.title} ${record.statusText} ${record.availability === 'published' ? record.sections.map((x) => x.text).join(' ') : ''}`
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
  const putSection = state.sqlite.prepare(`INSERT INTO funding_sections
    (source,id,language,section_index,field,heading,text,url,normalized_heading,normalized_text) VALUES (?,?,?,?,?,?,?,?,?,?)`);
  for (const record of inventory.records) record.sections.forEach((entry, sectionIndex) => putSection.run('nserc', record.id,
    record.language, sectionIndex, entry.field, entry.heading, entry.text, entry.url, normalizeForSearch(entry.heading), normalizeForSearch(entry.text)));
  const past = { ...edition('nserc-alpha', 'en'), title: 'Alpha Grant' };
  state.sqlite.prepare('INSERT INTO funding_versions VALUES (?,?,?,?,?,?,?)').run('nserc', 'nserc-alpha', 'en', '2026-11-19T12:00:00.000Z', 'r0', 'added', JSON.stringify(past));
  state.sqlite.prepare('INSERT INTO funding_versions VALUES (?,?,?,?,?,?,?)').run('nserc', 'nserc-alpha', 'en', inventory.observedAt, 'r1', 'changed', JSON.stringify(edition('nserc-alpha', 'en')));
  const env = { FUNDING_PREVIEW: 'on', CIVIC_DB: state.db } as unknown as Env;
  return { ...state, env };
}

async function get(db: D1Database, env: Env, path: string) {
  const prepared = prepareFunding(new URL(`https://local.invalid${path}`));
  if (!prepared) throw new Error('Expected funding API route.');
  return prepared(env)();
}

it('returns metadata-only search hits and never searches or emits section terms or snippets', async () => {
  const f = fixture();
  try {
    const result = FundingSearchResponse.parse(await get(f.db, f.env,
      '/api/funding-programs?source=nserc&language=en&query=research&limit=1'));
    expect(result).toMatchObject({ source: 'nserc', observedAt: '2026-11-20T12:00:00.000Z',
      revision: 'r1', rights: { metadataOnly: true, nonCommercialOnly: true, commercialUse: 'not-approved' },
      items: [{ id: 'nserc-alpha', revision: 'r1', language: 'en', title: 'Alpha Research Grant',
        status: 'open', statusText: 'Applications are open', availability: 'published' }] });
    expect(result.items[0]).not.toHaveProperty('sections');
    expect(result.items[0]).not.toHaveProperty('match');
    expect(result.items[0]).not.toHaveProperty('snippet');
    expect(result.nextOffset).toBeNull();
    expect(JSON.stringify(result)).not.toContain(sectionMarker);
    expect(result.rights.licence).toContain('Canada.ca Terms and conditions');
    expect(result.rights.licence).not.toMatch(/Open Government Licence/i);
    expect(result.rights.attribution).toContain('not the official version');

    // Section-only terms are not part of the searchable metadata index and never produce a hit or excerpt.
    const sectionOnly = FundingSearchResponse.parse(await get(f.db, f.env,
      '/api/funding-programs?source=nserc&language=en&query=researcher'));
    expect(sectionOnly.items).toEqual([]);
    const accentlessSectionOnly = FundingSearchResponse.parse(await get(f.db, f.env,
      '/api/funding-programs?source=nserc&language=fr&query=equipement'));
    expect(accentlessSectionOnly.items).toEqual([]);

    const metadataFrench = FundingSearchResponse.parse(await get(f.db, f.env,
      '/api/funding-programs?source=nserc&language=fr&query=alpha'));
    expect(metadataFrench.items).toMatchObject([{ id: 'nserc-alpha', language: 'fr', title: 'Alpha Research Grant' }]);
    expect(JSON.stringify(metadataFrench)).not.toContain('L’équipement scientifique');

    const browse = FundingSearchResponse.parse(await get(f.db, f.env,
      '/api/funding-programs?source=nserc&language=en&limit=1'));
    expect(browse.nextOffset).toBe(1);
    await expect(get(f.db, f.env, '/api/funding-programs?source=nserc&language=en&limit=1&offset=1&revision=old'))
      .rejects.toMatchObject({ status: 400 });
  } finally { f.close(); }
});

it('returns metadata-only lookup, coverage counts and paged metadata versions', async () => {
  const f = fixture();
  try {
    const lookup = FundingLookupResponse.parse(await get(f.db, f.env, '/api/funding-programs/nserc-alpha?language=en'));
    expect(lookup.item).toMatchObject({ id: 'nserc-alpha', revision: 'r1', language: 'en',
      title: 'Alpha Research Grant', url: 'https://example.test/en/nserc-alpha', status: 'open',
      statusText: 'Applications are open', availability: 'published' });
    expect(lookup.observedAt).toBe('2026-11-20T12:00:00.000Z');
    expect(lookup.item).not.toHaveProperty('sections');
    expect(lookup.rights.conditions.join(' ')).toContain('non-commercial');
    expect(JSON.stringify(lookup)).not.toContain(sectionMarker);

    const covered = FundingCatalogueCoverage.parse(await get(f.db, f.env, '/api/funding-programs/coverage?source=nserc'));
    expect(covered.recordsPerLanguage.en).toEqual({ total: 2, searchable: 1, metadataOnly: 1 });
    expect(covered.rights.metadataOnly).toBe(true);

    const history = FundingVersionsResponse.parse(await get(f.db, f.env,
      '/api/funding-programs/nserc-alpha/versions?language=en&limit=1'));
    expect(history).toMatchObject({ observedAt: '2026-11-20T12:00:00.000Z', revision: 'r1',
      rights: { metadataOnly: true }, items: [{ revision: 'r1', event: 'changed',
        edition: { title: 'Alpha Research Grant' } }], nextOffset: 1 });
    expect(history.items[0]?.edition).not.toHaveProperty('sections');
    const next = FundingVersionsResponse.parse(await get(f.db, f.env,
      '/api/funding-programs/nserc-alpha/versions?language=en&limit=1&offset=1&revision=r1'));
    expect(next.items[0]?.event).toBe('added');
    expect(JSON.stringify(next)).not.toContain(sectionMarker);
    await expect(get(f.db, f.env, '/api/funding-programs/esdc-anything?language=en'))
      .rejects.toMatchObject({ status: 501 });
  } finally { f.close(); }
});

it('fails closed when required metadata or catalogue coverage fields are missing', async () => {
  const f = fixture();
  try {
    f.sqlite.prepare(`UPDATE funding_editions SET url='http://example.test/nserc-alpha' WHERE id='nserc-alpha' AND language='en'`).run();
    await expect(get(f.db, f.env, '/api/funding-programs/nserc-alpha?language=en'))
      .rejects.toMatchObject({ status: 503 });
    f.sqlite.prepare(`UPDATE funding_catalogues SET observed_at='' WHERE source='nserc'`).run();
    await expect(get(f.db, f.env, '/api/funding-programs/coverage?source=nserc'))
      .rejects.toMatchObject({ status: 503 });
  } finally { f.close(); }
});
