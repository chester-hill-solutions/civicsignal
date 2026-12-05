import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { Miniflare, Response as LocalResponse } from 'miniflare';
import { expect, it, vi } from 'vitest';
import { parseConsultationCsv } from '../src/corpora/consultations';

const csvUrl = 'https://open.canada.ca/static/consultations_open.csv';
const schemaUrl = 'https://open.canada.ca/data/recombinant-published-schema/consultations.json';
const realCatalogue = process.env.CIVICSIGNAL_OUTCOMES_CATALOGUE;
const evidenceDirectory = process.env.CIVICSIGNAL_OUTCOMES_EVIDENCE;
const userAgent = 'civicsignal.ca research crawler (info@civicsignal.ca)';
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const page = (language: string, heading: string) => '<!doctype html><html lang="' + language + '"><head><title>' +
  heading + '</title></head><body><h1>' + heading + '</h1></body></html>';

/** Hermetic catalogue for CI: the fixture rows are historical, so this keeps one
 * closed current report and two rows that must be skipped. */
function hermeticCatalogue() {
  const header = parseConsultationCsv(readFileSync('test/fixtures/consultations/catalogue.csv', 'utf8')).header;
  const base = { owner_org_title: 'Health Canada | Santé Canada', start_date: '2025-01-01',
    profile_page_en: 'https://www.canada.ca/en/profile.html', profile_page_fr: 'https://www.canada.ca/fr/profil.html' };
  const rows = [
    { ...base, registration_number: 'C-9001', owner_org: 'hc-sc', title_en: 'Hermetic report',
      title_fr: 'Rapport hermétique', status: 'C', end_date: '2026-04-01', report_available_online: 'Y',
      report_link_en: 'https://accessible.canada.ca/consultations/hermetic/consultation-report',
      report_link_fr: 'https://accessibilite.canada.ca/consultations/hermetique/rapport-consultation' },
    { ...base, registration_number: 'C-9002', owner_org: 'hc-sc', title_en: 'Still open', title_fr: 'Encore ouverte',
      status: 'O', end_date: '2027-04-01', report_available_online: 'N' },
    { ...base, registration_number: 'C-9003', owner_org: 'hc-sc', title_en: 'No report', title_fr: 'Aucun rapport',
      status: 'C', end_date: '2026-04-01', report_available_online: 'N' },
  ];
  const escape = (value: string) => '"' + value.replaceAll('"', '""') + '"';
  return [header, ...rows.map(row => header.map(name => (row as Record<string, string>)[name] ?? ''))]
    .map(fields => fields.map(escape).join(',')).join('\n');
}

it.skipIf(process.env.CIVICSIGNAL_WORKERD_TESTS !== '1')(
  'bootstraps and replays the consultation outcome slice against isolated D1 and R2', async () => {
    const csv = realCatalogue ? await readFile(realCatalogue) : Buffer.from(hermeticCatalogue());
    const dictionary = await readFile('test/fixtures/consultations/schema.json');
    const directory = await mkdtemp(join(tmpdir(), 'civicsignal-outcomes-'));
    const bundle = await build({ entryPoints: ['services/consultations/worker.ts'], bundle: true, format: 'esm',
      platform: 'browser', target: 'es2022', external: ['node:*', 'cloudflare:*'], write: false });
    const name = 'consultations-outcomes-local';
    const outbound: string[] = [];
    const mf = new Miniflare({ unsafeTriggerHandlers: true, telemetry: { enabled: false },
      unsafeDevRegistryPath: join(directory, 'registry'), resourcePersistencePath: join(directory, 'state'),
      workers: [{ config: { name, compatibilityDate: '2026-10-22', compatibilityFlags: ['nodejs_compat'],
        env: { DB: { type: 'd1', id: name, dev: { remote: false } }, ARCHIVE: { type: 'r2', name, dev: { remote: false } },
          REFRESH: { type: 'workflow', name, worker: name, exportName: 'ConsultationsRefresh' },
          LOOKUP: { type: 'worker', worker: name, exportName: 'ConsultationLookup' } },
        exports: { ConsultationsRefresh: { type: 'workflow', name } },
        manifest: { mainModule: 'worker.js', modules: { 'worker.js': { type: 'esm', contents: bundle.outputFiles[0].text } } },
      }, dev: { outboundService: { type: 'fetcher', handler: async request => {
        outbound.push(request.url);
        if (request.url === csvUrl) return new LocalResponse(new Uint8Array(csv), { headers: { 'content-type': 'text/csv' } });
        if (request.url === schemaUrl) {
          return new LocalResponse(new Uint8Array(dictionary), { headers: { 'content-type': 'application/json' } });
        }
        if (!realCatalogue) {
          const french = request.url.includes('accessibilite.canada.ca') || /\/fr\//.test(request.url);
          return new LocalResponse(page(french ? 'fr' : 'en', french ? 'Ce que nous avons entendu' : 'What we heard'),
            { headers: { 'content-type': 'text/html; charset=utf-8' } });
        }
        const response = await fetch(request.url, { redirect: 'manual', headers: { 'user-agent': userAgent,
          accept: 'text/html,application/xhtml+xml' } });
        const body = response.body ? await response.arrayBuffer() : null;
        const headers: Record<string, string> = {};
        for (const key of ['content-type', 'location', 'content-range']) {
          const value = response.headers.get(key);
          if (value) headers[key] = value;
        }
        return new LocalResponse(body, { status: response.status, headers });
      } } } }] });
    try {
      const db = await mf.getD1Database('DB', name);
      const ddl = (await readFile('services/consultations/migrations/0001_consultations.sql', 'utf8')) + '\n' +
        (await readFile('services/consultations/migrations/0002_consultation_outcomes.sql', 'utf8')) + '\n' +
        (await readFile('services/consultations/migrations/0003_consultation_outcome_challenged.sql', 'utf8'));
      await db.batch(ddl.replace(/^--.*$/gm, '').split(';').map(statement => statement.trim())
        .filter(Boolean).map(statement => db.prepare(statement)));
      const bucket = await mf.getR2Bucket('ARCHIVE', name);
      const { REFRESH } = await mf.getBindings<{ REFRESH: Workflow }>(name);
      const address = await mf.ready;
      async function trigger(time: number) {
        const started = Date.now();
        const response = await fetch(new URL('/cdn-cgi/local/scheduled?cron=15+15+*+*+*&time=' + time + '&format=json', address));
        expect(await response.json()).toMatchObject({ outcome: 'ok' });
        const id = 'consultations-' + time;
        const instance = await REFRESH.get(id);
        await vi.waitFor(async () => {
          const status = await instance.status();
          expect(status.status, JSON.stringify(status.error)).toBe('complete');
        }, { timeout: 720000, interval: 500 });
        const receipt = await bucket.get('consultations/runs/' + id + '.json');
        if (!receipt) throw new Error('Missing consultations receipt for ' + id + '.');
        return { receipt: JSON.parse(await receipt.text()), seconds: (Date.now() - started) / 1000, id };
      }

      const time = Date.parse('2026-12-02T15:15:00.000Z');
      const first = await trigger(time);
      const outcomes = first.receipt.outcomes;
      expect(first.receipt.published.rows).toBeGreaterThan(0);
      expect(outcomes.editions).toBeGreaterThan(0);
      expect(outcomes.coverage).toMatch(realCatalogue ? /^(?:complete|degraded)$/ : /^complete$/);
      const editions = await db.prepare("SELECT report_id,language,source_url,final_url,body_sha256,body_bytes,object_key " +
        "FROM consultation_outcome_editions WHERE status='verified' ORDER BY report_id,language").all();
      const reports = await db.prepare('SELECT id,editions_verified,report_hash FROM consultation_outcome_reports ORDER BY id').all();
      expect(editions.results.length).toBe(outcomes.editions);
      expect(reports.results.length).toBe(outcomes.reports);
      const objects = new Map<string, number>();
      for (const object of (await bucket.list({ prefix: 'consultations/outcomes/' })).objects) objects.set(object.key, object.size);
      for (const row of editions.results) {
        expect(objects.get(String(row.object_key))).toBe(row.body_bytes);
        const object = await bucket.get(String(row.object_key));
        if (!object) throw new Error('Missing archived outcome object.');
        const bytes = new Uint8Array(await object.arrayBuffer());
        expect(sha256(bytes)).toBe(row.body_sha256);
      }
      expect((await db.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_runs').first<number>('n'))).toBe(1);

      const second = await trigger(time);
      expect(second.receipt).toEqual(first.receipt);
      // Outbound attempts include retries and allow-listed redirect hops; the
      // receipt counts one logical edition read per selected URL.
      const publisherAttempts = outbound.filter(url => url !== csvUrl && url !== schemaUrl).length;
      expect(publisherAttempts).toBeGreaterThanOrEqual(first.receipt.outcomes.requests);
      expect(first.receipt.outcomes.requests).toBeLessThanOrEqual(first.receipt.outcomes.candidates);
      // Settled assessments are reused; only the previous transport failures are rechecked,
      // once per distinct URL even when two reports share an edition.
      const unsettled = await db.prepare("SELECT COUNT(*) AS attempts, COUNT(DISTINCT source_url) AS urls " +
        "FROM consultation_outcome_attempts WHERE run_id=? " +
        "AND status IN ('fetch-error','http-error','verification-page','redirect-refused')")
        .bind(first.receipt.outcomes.runId).first<{ attempts: number; urls: number }>();
      const transientAttempts = Number(unsettled?.attempts ?? 0), transientUrls = Number(unsettled?.urls ?? 0);
      const later = await trigger(time + 86400000);
      expect(later.receipt.outcomes.editions).toBeGreaterThanOrEqual(first.receipt.outcomes.editions);
      expect(later.receipt.outcomes.requests).toBe(transientUrls);
      expect(later.receipt.outcomes.reused).toBe(first.receipt.outcomes.candidates - transientAttempts);
      expect(await db.prepare("SELECT COUNT(*) AS n FROM consultation_outcome_editions WHERE status='verified'")
        .first<number>('n')).toBe(later.receipt.outcomes.editions);
      const digests = await db.prepare("SELECT DISTINCT body_sha256 AS digest FROM consultation_outcome_editions " +
        "WHERE status='verified'").all();
      expect((await bucket.list({ prefix: 'consultations/outcomes/' })).objects.length).toBe(digests.results.length);
      expect(await db.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_reports').first<number>('n'))
        .toBe(later.receipt.outcomes.reports);
      expect(await db.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_runs').first<number>('n')).toBe(2);

      if (evidenceDirectory) {
        const november = JSON.parse(await readFile('docs/evidence/2026-11-29/consultation-outcomes-recent-replay.json', 'utf8'));
        const current = new Map(editions.results.map(row => [String(row.report_id) + '/' + String(row.language), row]));
        const cohort = november.rows.map((row: { consultation_id: string; language: string; source_url: string;
          body_sha256: string }) => ({
          reportId: row.consultation_id, language: row.language, sourceUrl: row.source_url,
          verifiedToday: current.has(row.consultation_id + '/' + row.language),
          bodyUnchanged: current.get(row.consultation_id + '/' + row.language)?.body_sha256 === row.body_sha256,
          bodySha256: current.get(row.consultation_id + '/' + row.language)?.body_sha256 ?? null,
        }));
        await writeFile(join(evidenceDirectory, 'reg-05.json'), JSON.stringify({
          family: 'REG-05', service: 'consultations',
          observedAt: first.receipt.observedAt,
          catalogue: { ...first.receipt.sources.csv, csvSha256: first.receipt.sources.csv.sha256,
            csvBytes: first.receipt.sources.csv.bytes, rows: first.receipt.published.rows,
            revision: first.receipt.published.revision },
          dictionary: first.receipt.sources.schema,
          selector: { windowStart: first.receipt.outcomes.windowStart,
            selectedReports: first.receipt.outcomes.reportsSelected,
            candidates: first.receipt.outcomes.candidates,
            verifiedReports: reports.results.length, editions: first.receipt.outcomes.editions },
          editions: editions.results,
          d1: {
            reports: reports.results.length, editions: editions.results.length,
            bilingualReports: reports.results.filter(row => row.editions_verified === 2).length,
            runs: 2, attempts: (await db.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_attempts')
              .first<number>('n')),
            assessments: (await db.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_editions')
              .first<number>('n')),
          },
          r2: { objects: objects.size, bytes: [...objects.values()].reduce((sum, size) => sum + size, 0) },
          seconds: { firstOccurrence: first.seconds, sameOccurrenceReplay: second.seconds, nextOccurrence: later.seconds },
          idempotency: {
            sameOccurrenceReceiptEqual: JSON.stringify(second.receipt) === JSON.stringify(first.receipt),
            sameOccurrenceRequests: first.receipt.outcomes.requests,
            outboundAttempts: publisherAttempts,
            nextOccurrenceRequests: later.receipt.outcomes.requests,
            nextOccurrenceReused: later.receipt.outcomes.reused,
            nextOccurrenceTransientAttempts: transientAttempts,
            nextOccurrenceTransientUrls: transientUrls,
            verifiedEditionsAfterNextOccurrence: later.receipt.outcomes.editions,
            distinctObjectDigests: digests.results.length,
            publicationRowsWritten: first.receipt.outcomes.rowsWritten,
          },
          novemberCohort: { editions: november.selectedOutcomeReports, cohort },
          hostedPreflight: null,
        }, null, 2) + '\n');
      }
    } finally {
      await mf.dispose();
      await rm(directory, { recursive: true, force: true });
    }
  }, 900000);
