import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OUTCOME_EDITION_BYTES, acquireConsultationOutcomes, outcomeAllowedHost, outcomeObjectKey, publishConsultationOutcomes,
  readConsultationOutcomeState, selectConsultationOutcomes, validateOutcomeReport, verifyConsultationOutcomes,
} from '../services/consultations/outcomes';
import { parseConsultationCsv } from '../src/corpora/consultations';
import { testD1 } from './helpers/d1';
import { memoryBucket } from './helpers/snapshot-qualification';

const schema = readFileSync('services/consultations/migrations/0001_consultations.sql', 'utf8') + '\n' +
  readFileSync('services/consultations/migrations/0002_consultation_outcomes.sql', 'utf8') + '\n' +
  readFileSync('services/consultations/migrations/0003_consultation_outcome_challenged.sql', 'utf8');
const dictionary = JSON.parse(readFileSync('test/fixtures/consultations/schema.json', 'utf8'));
const header = parseConsultationCsv(readFileSync('test/fixtures/consultations/catalogue.csv', 'utf8')).header;
const observedAt = '2026-12-02T15:15:00.000Z';

const close: Array<() => void> = [];
function open() {
  const fixture = testD1({ schema });
  close.push(fixture.close);
  return fixture;
}
afterEach(() => { while (close.length) close.pop()?.(); });

function catalogue(rows: Record<string, string>[]) {
  const escape = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  return [header, ...rows.map(row => header.map(name => row[name] ?? ''))]
    .map(fields => fields.map(escape).join(',')).join('\n');
}

const link = (registration: number, owner: string, end: string, extra: Record<string, string> = {}) => ({
  registration_number: 'C-' + registration, owner_org: owner, owner_org_title: owner + ' | ' + owner,
  title_en: 'Consultation ' + registration, title_fr: 'Consultation ' + registration + ' FR',
  status: 'C', start_date: '2025-01-01', end_date: end, report_available_online: 'Y',
  profile_page_en: 'https://www.canada.ca/en/profile.html', profile_page_fr: 'https://www.canada.ca/fr/profil.html',
  ...extra,
});

function at<T>(values: T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error('Missing test fixture row.');
  return value;
}

const page = (language: string, heading: string) => '<!doctype html><html lang="' + language + '"><head><title>' +
  heading + '</title></head><body><h1>' + heading + '</h1></body></html>';

const selectionCsv = catalogue([
  link(1, 'hc-sc', '2026-04-01', {
    report_link_en: 'https://www.canada.ca/en/what-we-heard.html',
    report_link_fr: 'https://www.canada.ca/fr/ce-que-nous-avons-entendu.html',
  }),
  link(2, 'hc-sc', '2024-06-01', {
    report_link_en: 'https://www.canada.ca/en/what-we-heard-2.html',
    report_link_fr: 'https://www.canada.ca/fr/ce-que-nous-avons-entendu-2.html',
  }),
  link(3, 'hc-sc', '2027-06-01', { status: 'O', report_link_en: 'https://www.canada.ca/en/what-we-heard-3.html' }),
  link(4, 'tc', '2025-05-01', {
    report_link_en: 'https://example.com/en/what-we-heard.html',
    report_link_fr: 'https://example.com/fr/ce-que-nous-avons-entendu.html',
  }),
  link(5, 'tc', '2025-05-01', {
    report_link_en: 'https://tc.canada.ca/en/what-we-heard.pdf',
    report_link_fr: 'https://tc.canada.ca/fr/ce-que-nous-avons-entendu.pdf',
  }),
  link(6, 'tc', '2025-05-01', {
    report_link_en: 'What we heard report - Canada.ca', report_link_fr: 'Rapport - Ce que nous avons entendu',
  }),
  link(7, 'statcan', '2025-05-01', {
    report_link_en: 'https://www.statcan.gc.ca/en/consultation/what-we-heard', report_link_fr: 'N/A',
  }),
]);

const sourceUrls = {
  en: 'https://www.canada.ca/en/what-we-heard.html',
  fr: 'https://www.canada.ca/fr/ce-que-nous-avons-entendu.html',
  en2: 'https://www.statcan.gc.ca/en/consultation/what-we-heard',
};

function selection() {
  return selectConsultationOutcomes({ csvText: selectionCsv, dictionaryJson: dictionary, observedAt });
}

function publisher(overrides: Record<string, () => Response> = {}) {
  const requests: string[] = [];
  const send = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requests.push(url);
    if (init?.redirect !== 'manual') throw new Error('Outcome fetch must not follow redirects implicitly.');
    const override = overrides[url];
    if (override) return override();
    if (url === sourceUrls.en) return new Response(page('en', 'What we heard: Alpha consultation'), { headers: { 'content-type': 'text/html' } });
    if (url === sourceUrls.fr) return new Response(page('fr', 'Ce que nous avons entendu : consultation Alpha'), { headers: { 'content-type': 'text/html' } });
    if (url === sourceUrls.en2) return new Response(page('en', 'What we heard report'), { headers: { 'content-type': 'text/html' } });
    throw new TypeError('Unexpected outcome URL: ' + url);
  }) as typeof fetch;
  return { send, requests };
}

async function acquire(selected = selection(), overrides: Record<string, () => Response> = {},
  options: { maxRequests?: number; maxBytes?: number } = {}) {
  const archive = memoryBucket();
  const acquisition = await acquireConsultationOutcomes(archive.bucket as never, selected, new Map(),
    { send: publisher(overrides).send, observedAt: selected.observedAt, ...options });
  return { archive, acquisition, selected };
}

describe('standing consultation outcome selector', () => {
  it('discovers reports from the publisher index with an exact origin allow-list and a standing window', () => {
    const selected = selection();
    expect(selected.since).toBe('2025-01-01');
    expect(selected.reports.map(report => report.reportId)).toEqual(['hc-sc_C-1', 'statcan_C-7']);
    expect(selected.editions).toBe(3);
    expect(selected.reports[0]?.editions.map(edition => edition.sourceUrl))
      .toEqual([sourceUrls.en, sourceUrls.fr]);
    expect(selected.skipped).toMatchObject({ openOrPlanned: 1, outsideWindow: 1, withoutReportLink: 3 });
    expect(selected.skipped.refusedLink).toBe(7);
    expect(selected.reports.every(report => report.editions.every(edition =>
      new URL(edition.sourceUrl).protocol === 'https:'))).toBe(true);
  });

  it('accepts the OTC CTA portal host and still refuses a host the publisher does not name', () => {
    expect(outcomeAllowedHost('https://portail-portal.otc-cta.gc.ca/en/what-we-heard')).toBe('portail-portal.otc-cta.gc.ca');
    expect(outcomeAllowedHost('https://otc-cta.gc.ca/en/what-we-heard')).toBe('otc-cta.gc.ca');
    expect(outcomeAllowedHost('https://example.com/en/what-we-heard')).toBeNull();
    expect(outcomeAllowedHost('https://portail.otc-cta.gc.ca/en/what-we-heard')).toBeNull();
    expect(outcomeAllowedHost('http://portail-portal.otc-cta.gc.ca/en/what-we-heard')).toBeNull();
  });

  it('moves the standing window with the observation and rejects an invalid one', () => {
    expect(selectConsultationOutcomes({ csvText: selectionCsv, dictionaryJson: dictionary,
      observedAt: '2027-01-04T00:00:00.000Z' }).since).toBe('2026-01-01');
    expect(() => selectConsultationOutcomes({ csvText: selectionCsv, dictionaryJson: dictionary,
      observedAt, since: 'last year' })).toThrow('window');
  });

  it('repairs only the exact GAC Costa Rica English duplicate report URL', () => {
    const canonical = 'https://international.canada.ca/en/global-affairs/consultations/trade/2025-02-15-costa-rica/report';
    const duplicate = `${canonical}%20${canonical}`;
    const selected = selectConsultationOutcomes({
      csvText: catalogue([
        link(58, 'dfatd-maecd', '2025-03-16', {
          registration_number: 'C0000586',
          report_link_en: duplicate,
          report_link_fr: duplicate,
        }),
        link(58, 'other-provider', '2025-03-16', {
          registration_number: 'C0000586',
          report_link_en: duplicate,
        }),
      ]), dictionaryJson: dictionary, observedAt,
    });
    const gac = selected.reports.find(report => report.reportId === 'dfatd-maecd_C0000586');
    expect(gac?.editions.find(edition => edition.language === 'en')).toMatchObject({
      sourceUrl: canonical, publishedUrl: duplicate,
    });
    expect(gac?.editions.find(edition => edition.language === 'fr')?.sourceUrl)
      .toBe(duplicate);
    expect(selected.reports.find(report => report.reportId === 'other-provider_C0000586')
      ?.editions[0]?.sourceUrl).toBe(duplicate);
  });

  it('repairs the space-separated GAC duplicate with trailing whitespace', () => {
    const canonical = 'https://international.canada.ca/en/global-affairs/consultations/trade/2025-02-15-costa-rica/report';
    const duplicate = `${canonical} ${canonical} `;
    const selected = selectConsultationOutcomes({
      csvText: catalogue([
        link(58, 'dfatd-maecd', '2025-03-16', {
          registration_number: 'C0000586',
          report_link_en: duplicate,
          report_link_fr: canonical,
        }),
      ]), dictionaryJson: dictionary, observedAt,
    });
    expect(selected.reports.find(report => report.reportId === 'dfatd-maecd_C0000586')
      ?.editions.find(edition => edition.language === 'en')).toMatchObject({
      sourceUrl: canonical, publishedUrl: duplicate.trim(),
    });
  });

  it('validates the publisher language and outcome heading instead of trusting the index', () => {
    const english = new TextEncoder().encode(page('en-CA', 'What we heard: Alpha'));
    expect(validateOutcomeReport(english, 'text/html', 'en')).toContain('what we heard');
    expect(() => validateOutcomeReport(english, 'text/html', 'fr')).toThrow('language');
    expect(() => validateOutcomeReport(english, 'application/pdf', 'en')).toThrow('media type');
    const unrelated = new TextEncoder().encode(page('en', 'Accessibility plan 2026-2028'));
    expect(() => validateOutcomeReport(unrelated, 'text/html', 'en')).toThrow('outcome title');
    const robot = new TextEncoder().encode('<html lang="en"><body><noscript>We need to verify that you\'re not a robot</noscript></body></html>');
    expect(() => validateOutcomeReport(robot, 'text/html', 'en')).toThrow('verification');
  });
});

describe('bounded outcome acquisition', () => {
  it('archives verified editions once and reuses identical URLs across reports', async () => {
    const selected = selection();
    at(selected.reports, 1).editions.push({ ...at(at(selected.reports, 0).editions, 0), language: 'en' });
    const { archive, acquisition } = await acquire(selected);
    expect(acquisition.coverage).toBe('complete');
    expect(acquisition.requests).toBe(3);
    const verified = acquisition.attempts.filter(attempt => attempt.status === 'verified');
    expect(verified).toHaveLength(4);
    const sample = at(verified, 0);
    const object = archive.objects.get(String(sample.objectKey));
    expect(object?.bytes.length).toBe(sample.bytes);
    expect(sample.objectKey).toBe(outcomeObjectKey(String(sample.sha256)));
  });

  it('records a redirect off the allow-list, an HTTP failure and an oversized body without publishing them', async () => {
    const selected = selection();
    const { acquisition } = await acquire(selected, {
      [sourceUrls.en]: () => new Response(null, { status: 302, headers: { location: 'https://example.com/what-we-heard' } }),
      [sourceUrls.fr]: () => new Response(null, { status: 503 }),
      [sourceUrls.en2]: () => new Response('x'.repeat(OUTCOME_EDITION_BYTES + 1), { headers: { 'content-type': 'text/html' } }),
    });
    const status = new Map(acquisition.attempts.map(attempt => [attempt.sourceUrl, attempt.status]));
    expect(status.get(sourceUrls.en)).toBe('redirect-refused');
    expect(status.get(sourceUrls.fr)).toBe('http-error');
    expect(acquisition.coverage).toBe('degraded');
    expect(acquisition.requests).toBe(3);
  });

  it('records a 202 or AWS WAF challenge as challenged without reading its body or retrying it', async () => {
    let challengedCalls = 0;
    const { acquisition } = await acquire(selection(), {
      [sourceUrls.en]: () => {
        challengedCalls++;
        return new Response('<html>challenge</html>', { status: 202,
          headers: { 'content-type': 'text/html', 'x-amzn-waf-action': 'challenge' } });
      },
      [sourceUrls.en2]: () => {
        challengedCalls++;
        return new Response('<html>accepted</html>', { status: 202, headers: { 'content-type': 'text/html' } });
      },
    });
    const waf = acquisition.attempts.find(attempt => attempt.sourceUrl === sourceUrls.en);
    expect(waf).toMatchObject({ status: 'challenged', httpStatus: 202, bytes: 0, sha256: null, objectKey: null });
    expect(waf?.detail).toContain('AWS WAF challenge');
    expect(waf?.detail).toContain('not parsed as content');
    const accepted = acquisition.attempts.find(attempt => attempt.sourceUrl === sourceUrls.en2);
    expect(accepted).toMatchObject({ status: 'challenged', httpStatus: 202 });
    expect(accepted?.detail).toContain('HTTP 202');
    expect(challengedCalls).toBe(2);
    expect(acquisition.requests).toBe(3);
    expect(acquisition.coverage).toBe('degraded');
  });

  it('stops at the request budget and marks the rest rather than guessing a URL', async () => {
    const { acquisition } = await acquire(selection(), {}, { maxRequests: 1 });
    expect(acquisition.requests).toBe(1);
    expect(acquisition.coverage).toBe('degraded');
    expect(acquisition.attempts.filter(attempt => attempt.status === 'request-budget')).toHaveLength(2);
  });

  it('retries a transport failure and answers with the archived original', async () => {
    let calls = 0;
    const send = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url !== sourceUrls.en && url !== sourceUrls.fr && url !== sourceUrls.en2) throw new TypeError('Unexpected outcome URL.');
      calls++;
      if (calls === 1) throw new TypeError('connection reset');
      const french = url.includes('/fr/');
      return new Response(page(french ? 'fr' : 'en', french ? 'Ce que nous avons entendu' : 'What we heard'),
        { headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
    const archive = memoryBucket();
    const acquisition = await acquireConsultationOutcomes(archive.bucket as never, selection(), new Map(),
      { send, observedAt });
    expect(acquisition.coverage).toBe('complete');
    expect(calls).toBe(4);
    expect(acquisition.requests).toBe(3);
  });
});

describe('idempotent outcome publication', () => {
  it('writes one report row, one edition row per language and replays the same occurrence', async () => {
    const { db, sqlite } = open();
    const { archive, acquisition, selected } = await acquire();
    const input = { catalogueRevision: 'a'.repeat(64), catalogueObservedAt: observedAt, selection: selected, acquisition };
    const first = await publishConsultationOutcomes(db, input);
    expect(first).toMatchObject({ replayed: false, reports: 2, editions: 3, verified: 3, failed: 0, coverage: 'complete' });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_reports').get()?.n).toBe(2);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM consultation_outcome_editions WHERE status='verified'").get()?.n).toBe(3);
    expect(sqlite.prepare('SELECT editions_verified FROM consultation_outcome_reports WHERE id=?').get('hc-sc_C-1')?.editions_verified).toBe(2);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_runs').get()?.n).toBe(1);
    const digests = sqlite.prepare('SELECT report_id,language,body_sha256 FROM consultation_outcome_editions ORDER BY report_id,language').all();
    const replay = await publishConsultationOutcomes(db, input);
    expect(replay).toMatchObject({ replayed: true, reports: 2, editions: 3, rowsWritten: 0 });
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_runs').get()?.n).toBe(1);
    expect(sqlite.prepare('SELECT report_id,language,body_sha256 FROM consultation_outcome_editions ORDER BY report_id,language').all())
      .toEqual(digests);
    await expect(verifyConsultationOutcomes(archive.bucket as never, db)).resolves.toMatchObject({ reports: 2, editions: 3, bilingual: 1 });
  });

  it('refuses to drop a verified edition when a later run is partial', async () => {
    const { db, sqlite } = open();
    const first = await acquire();
    await publishConsultationOutcomes(db, { catalogueRevision: 'b'.repeat(64), catalogueObservedAt: observedAt,
      selection: first.selected, acquisition: first.acquisition });
    const before = sqlite.prepare('SELECT report_id,language,source_url,body_sha256 FROM consultation_outcome_editions ORDER BY report_id,language').all();
    const reportHash = sqlite.prepare('SELECT report_hash FROM consultation_outcome_reports WHERE id=?').get('hc-sc_C-1')?.report_hash;

    const later = '2026-12-03T15:15:00.000Z';
    const selected = structuredClone(first.selected);
    selected.observedAt = later;
    at(at(selected.reports, 0).editions, 0).sourceUrl = 'https://www.canada.ca/en/moved-what-we-heard.html';
    const acquisition = await acquireConsultationOutcomes(first.archive.bucket as never, selected,
      await readConsultationOutcomeState(db), { send: publisher({
        'https://www.canada.ca/en/moved-what-we-heard.html': () => new Response(null, { status: 503 }),
      }).send, observedAt: later });
    const partial = await publishConsultationOutcomes(db, { catalogueRevision: 'c'.repeat(64),
      catalogueObservedAt: later, selection: selected, acquisition });
    expect(partial).toMatchObject({ replayed: false, coverage: 'degraded', reports: 2, editions: 3 });
    expect(partial.failed).toBeGreaterThan(0);
    expect(sqlite.prepare('SELECT report_id,language,source_url,body_sha256 FROM consultation_outcome_editions ORDER BY report_id,language').all())
      .toEqual(before);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM consultation_outcome_attempts WHERE status='http-error'").get()?.n).toBe(1);
    expect(sqlite.prepare('SELECT report_hash FROM consultation_outcome_reports WHERE id=?').get('hc-sc_C-1')?.report_hash)
      .toBe(reportHash);
  });

  it('reuses verified originals on a new occurrence and keeps one row per report', async () => {
    const { db, sqlite } = open();
    const first = await acquire();
    await publishConsultationOutcomes(db, { catalogueRevision: 'd'.repeat(64), catalogueObservedAt: observedAt,
      selection: first.selected, acquisition: first.acquisition });
    const prior = sqlite.prepare('SELECT body_sha256 FROM consultation_outcome_editions WHERE report_id=? AND language=?')
      .get('hc-sc_C-1', 'en')?.body_sha256;
    const later = '2026-12-04T15:15:00.000Z';
    const selected = structuredClone(first.selected);
    selected.observedAt = later;
    const acquisition = await acquireConsultationOutcomes(first.archive.bucket as never, selected,
      await readConsultationOutcomeState(db), { send: publisher().send, observedAt: later });
    expect(acquisition.requests).toBe(0);
    expect(acquisition.reused).toBe(3);
    const next = await publishConsultationOutcomes(db, { catalogueRevision: 'e'.repeat(64),
      catalogueObservedAt: later, selection: selected, acquisition });
    expect(next).toMatchObject({ replayed: false, editions: 3, reports: 2, rowsWritten: 0 });
    expect(sqlite.prepare('SELECT body_sha256 FROM consultation_outcome_editions WHERE report_id=? AND language=?')
      .get('hc-sc_C-1', 'en')?.body_sha256).toBe(prior);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_reports').get()?.n).toBe(2);
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_runs').get()?.n).toBe(2);
  });

  it('settles a terminal rejection so a standing run does not refetch it', async () => {
    const { db, sqlite } = open();
    const selected = selection();
    const archive = memoryBucket();
    const rejected = await acquireConsultationOutcomes(archive.bucket as never, selected, new Map(), {
      send: publisher({ [sourceUrls.en]: () => new Response(page('en', 'Accessibility plan 2026-2028'),
        { headers: { 'content-type': 'text/html' } }) }).send, observedAt });
    await publishConsultationOutcomes(db, { catalogueRevision: 'g'.repeat(64), catalogueObservedAt: observedAt,
      selection: selected, acquisition: rejected });
    expect(sqlite.prepare('SELECT status FROM consultation_outcome_editions WHERE report_id=? AND language=?')
      .get('hc-sc_C-1', 'en')?.status).toBe('not-outcome-report');
    const settled = await acquireConsultationOutcomes(archive.bucket as never, selected,
      await readConsultationOutcomeState(db), { send: publisher().send, observedAt });
    expect(settled.requests).toBe(0);
    expect(settled.reused).toBe(3);
  });

  it('retries a transport failure on the next run instead of settling it', async () => {
    const { db, sqlite } = open();
    const selected = selection();
    const transient = await acquireConsultationOutcomes(memoryBucket().bucket as never, selected, new Map(), {
      send: publisher({ [sourceUrls.en]: () => new Response(null, { status: 503 }) }).send, observedAt });
    await publishConsultationOutcomes(db, { catalogueRevision: 'h'.repeat(64), catalogueObservedAt: observedAt,
      selection: selected, acquisition: transient });
    expect(sqlite.prepare('SELECT status FROM consultation_outcome_editions WHERE report_id=? AND language=?')
      .get('hc-sc_C-1', 'en')).toBeUndefined();
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_attempts WHERE status=?').get('http-error')?.n).toBe(1);
    const retried = await acquireConsultationOutcomes(memoryBucket().bucket as never, selected,
      await readConsultationOutcomeState(db), { send: publisher().send, observedAt });
    expect(retried.requests).toBe(1);
    expect(retried.attempts.find(attempt => attempt.language === 'en' && attempt.reportId === 'hc-sc_C-1')?.status)
      .toBe('verified');
  });

  it('rejects an acquisition that does not cover the selection', async () => {
    const { db } = open();
    const { acquisition, selected } = await acquire();
    acquisition.attempts.pop();
    await expect(publishConsultationOutcomes(db, { catalogueRevision: 'f'.repeat(64),
      catalogueObservedAt: observedAt, selection: selected, acquisition })).rejects.toThrow('does not cover');
  });
});

describe('consultation outcome migration', () => {
  it('enforces stable report identity, edition digests and content-addressed objects', () => {
    const { sqlite } = open();
    expect(sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row => row.name))
      .toEqual(expect.arrayContaining(['consultation_outcome_attempts', 'consultation_outcome_editions',
        'consultation_outcome_reports', 'consultation_outcome_runs']));
    expect(() => sqlite.exec("INSERT INTO consultation_outcome_editions " +
      "(report_id,language,status,checked_at,catalogue_revision,catalogue_observed_at) " +
      "VALUES ('hc-sc_C-1','en','verified','now','r','now')")).toThrow();
    expect(() => sqlite.exec("INSERT INTO consultation_outcome_editions " +
      "(report_id,language,status,body_sha256,body_bytes,object_key,checked_at,catalogue_revision,catalogue_observed_at) " +
      "VALUES ('hc-sc_C-1','en','verified','" + 'x'.repeat(64) + "',12,'consultations/outcomes/other.html','now','r','now')")).toThrow();
    expect(() => sqlite.exec("INSERT INTO consultation_outcome_editions " +
      "(report_id,language,status,body_sha256,body_bytes,object_key,checked_at,catalogue_revision,catalogue_observed_at) " +
      "VALUES ('hc-sc_C-1','de','verified','" + 'x'.repeat(64) + "',12,'consultations/outcomes/" + 'x'.repeat(64) + ".html','now','r','now')")).toThrow();
    sqlite.exec("INSERT INTO consultation_outcome_editions " +
      "(report_id,language,status,body_sha256,body_bytes,object_key,checked_at,catalogue_revision,catalogue_observed_at) " +
      "VALUES ('hc-sc_C-1','en','verified','" + 'x'.repeat(64) + "',12,'consultations/outcomes/" + 'x'.repeat(64) + ".html','now','r','now')");
    expect(() => sqlite.exec("INSERT INTO consultation_outcome_editions " +
      "(report_id,language,status,body_sha256,body_bytes,object_key,checked_at,catalogue_revision,catalogue_observed_at) " +
      "VALUES ('hc-sc_C-1','en','verified','" + 'y'.repeat(64) + "',12,'consultations/outcomes/" + 'y'.repeat(64) + ".html','now','r','now')")).toThrow();
    expect(() => sqlite.exec("INSERT INTO consultation_outcome_reports " +
      "(id,source,registration_number,owner_org,report_hash,editions_verified,catalogue_revision," +
      " catalogue_observed_at,first_observed_at,last_observed_at,last_selected_at) " +
      "VALUES ('hc-sc_C-1','canada','C-1','hc-sc','" + 'z'.repeat(64) + "',3,'r','now','now','now','now')")).toThrow();
  });

  it('keeps challenged attempt-only so the edition CHECK stays narrow', () => {
    const { sqlite } = open();
    sqlite.exec("INSERT INTO consultation_outcome_attempts " +
      "(run_id,report_id,language,source_url,status,http_status,detail,checked_at) " +
      "VALUES ('run','hc-sc_C-1','en','https://natural-resources.canada.ca/x','challenged',202,'AWS WAF challenge','now')");
    expect(sqlite.prepare('SELECT status,http_status FROM consultation_outcome_attempts').get())
      .toEqual({ status: 'challenged', http_status: 202 });
    expect(() => sqlite.exec("INSERT INTO consultation_outcome_editions " +
      "(report_id,language,status,checked_at,catalogue_revision,catalogue_observed_at) " +
      "VALUES ('hc-sc_C-1','fr','challenged','now','r','now')")).toThrow();
  });
});
