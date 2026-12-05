import { describe, expect, it } from 'vitest';
import { noticesReport, payload } from '../services/committee-replay/schema';

const sha = 'a'.repeat(64);
const manifest = { key: 'weekly/committee-notices/committee-notices-1/latest.json', sha256: sha, bytes: 10 };

describe('committee replay payload', () => {
  it('defaults an existing replay occurrence to replay mode', () => {
    expect(payload.parse({ scheduledTime: 1 })).toEqual({ scheduledTime: 1, mode: 'replay' });
  });

  it('accepts a bounded notices occurrence and rejects a zero bound', () => {
    expect(payload.parse({ scheduledTime: 1, mode: 'notices', noticesMaxCommittees: 2 }))
      .toEqual({ scheduledTime: 1, mode: 'notices', noticesMaxCommittees: 2 });
    expect(payload.safeParse({ scheduledTime: 1, mode: 'notices', noticesMaxCommittees: 0 }).success).toBe(false);
  });
});

describe('notices report', () => {
  const report = {
    scope: 'notices', phase: 'complete', complete: true,
    notices: {
      occurrence: 'committee-notices-1',
      manifest: { key: 'weekly/committee-notices/committee-notices-1/sources/inventories/committee-notices/' + sha + '.json',
        sha256: sha, bytes: 1 },
      previousManifest: null,
      lastGood: manifest,
      coverage: { session: '45-1', noticesPerLanguage: { en: 1, fr: 1 }, paired: 1, linkedOriginals: 'deferred' },
      outcomes: { verified: 1, partial: 0, refused: 1, challenged: 1, timeout: 0, 'not-modified': 0 },
      failures: [{
        url: 'https://natural-resources.canada.ca/x', outcome: 'challenged', httpStatus: 202,
        checkedAt: '2026-12-05T00:00:00.000Z', attempts: 3, lastGood: true,
      }],
      replayed: true, sourcesVerified: 1, bytesVerified: 1, requests: 1, reused: 0,
    },
  };

  it('accepts the stable taxonomy with last-good state', () => {
    expect(noticesReport.parse(report).notices.failures[0]?.outcome).toBe('challenged');
  });

  it('refuses an outcome outside the taxonomy', () => {
    const bad = structuredClone(report);
    bad.notices.failures[0].outcome = 'no-data';
    expect(noticesReport.safeParse(bad).success).toBe(false);
  });
});
