import { describe, expect, it } from 'vitest';
import { parsePinnedReceipt } from '../services/consultation-notices/contract';

const digest = 'a'.repeat(64);
const csvUrl = 'https://open.canada.ca/static/consultations_open.csv';
const oldSchemaUrl = 'https://open.canada.ca/data/recombinant-published-schema/consultations.json';
const newSchemaUrl = 'https://open.canada.ca/data/recombinant/published-schema/consultations.json';

function receipt(schemaInput: string) {
  return {
    instanceId: 'consultations-1797004500000',
    observedAt: '2026-12-11T15:55:00.000Z',
    sources: {
      csv: { input: csvUrl, archivedAs: `consultations/sources/${digest}.csv`, bytes: 10, sha256: digest },
      schema: { input: schemaInput, archivedAs: `consultations/sources/${digest}.json`, bytes: 10, sha256: digest },
    },
    published: { revision: digest, observedAt: '2026-12-11T15:55:00.000Z', rows: 1, sampleId: 'x', sampleTitles: { en: 'E', fr: 'F' } },
    lookup: { id: 'x', titles: { en: 'E', fr: 'F' } },
  };
}

describe('pinned consultations receipt contract', () => {
  it.each([oldSchemaUrl, newSchemaUrl])('accepts the %s generation', (url) => {
    expect(parsePinnedReceipt(receipt(url)).sources.schema.input).toBe(url);
  });

  it('refuses a foreign schema source and names the field', () => {
    expect(() => parsePinnedReceipt(receipt('https://example.com/consultations.json')))
      .toThrow(/sources\.schema\.input/);
  });

  it('names the field when a required value is missing', () => {
    const broken: Record<string, unknown> = receipt(newSchemaUrl);
    delete (broken.published as Record<string, unknown>).rows;
    expect(() => parsePinnedReceipt(broken)).toThrow(/published\.rows/);
  });
});
