import { createHash } from 'node:crypto';
import {
  consultationFromRow, parseConsultationCsv, readConsultationDictionary,
} from '../../src/corpora/consultations';
import { textSha256 } from '../../src/corpora/text-store';
import { readBoundedBody } from './acquire';

/** Publisher origins that the consultations index actually names. Exact hosts
 * only: a redirect or a new subdomain is refused and recorded, then added here
 * deliberately rather than being trusted because it ends in .gc.ca. */
export const OUTCOME_ORIGINS = [
  'accessible.canada.ca', 'accessibilite.canada.ca', 'bureau-concurrence.canada.ca',
  'canada.ca', 'www.canada.ca', 'canadagazette.gc.ca', 'gazette.gc.ca',
  'international.canada.ca', 'inspection.canada.ca', 'ised-isde.canada.ca',
  'natural-resources.canada.ca', 'ressources-naturelles.canada.ca',
  'open.canada.ca', 'ouvert.canada.ca', 'otc-cta.gc.ca', 'portail-portal.otc-cta.gc.ca',
  'species-registry.canada.ca', 'registre-especes.canada.ca',
  'tc.canada.ca', 'wwwapps.tc.gc.ca', 'www.cbsa-asfc.gc.ca',
  'www.cer-rec.gc.ca', 'www.cerdialogue.ca', 'dialogueregie.ca',
  'www.dfo-mpo.gc.ca', 'www.pac.dfo-mpo.gc.ca',
  'www.justice.gc.ca', 'www.osfi-bsif.gc.ca',
  'www.publicsafety.gc.ca', 'www.securitepublique.gc.ca',
  'www.sac-isc.gc.ca', 'www.statcan.gc.ca', 'www12.statcan.gc.ca',
  'www.veterans.gc.ca',
] as const;

export const OUTCOME_EDITION_BYTES = 12 * 1024 * 1024;
export const OUTCOME_RUN_BYTES = 48 * 1024 * 1024;
export const OUTCOME_RUN_REQUESTS = 240;
export const OUTCOME_REDIRECTS = 3;
export const OUTCOME_TIMEOUT_MS = 35_000;
export const OUTCOME_HEADING_SCAN_BYTES = 2 * 1024 * 1024;
export const OUTCOME_USER_AGENT = 'civicsignal.ca research crawler (info@civicsignal.ca)';

const VERIFIED = 'verified' as const;
const TERMINAL = new Set<string>([
  VERIFIED, 'not-outcome-report', 'missing-link', 'unrecognized-link-kind',
  'unrecognized-host', 'unrecognized-url', 'insecure-url',
]);
const NON_HTML = /\.(?:pdf|docx?|xlsx?|zip|rtf|odt|odp|pptx?)$/i;
const HEADING = {
  en: /(?:^|[:—–|]\s*)what we heard\b/,
  fr: /(?:^|[:—–|]\s*)(?:rapport(?: sur)?\s+)?(?:«\s*)?ce que nous avons entendu\b/,
};

export type OutcomeLanguage = 'en' | 'fr';
export type OutcomeStatus = typeof VERIFIED | 'not-outcome-report' | 'verification-page' |
  'missing-link' | 'unrecognized-link-kind' | 'unrecognized-host' | 'unrecognized-url' |
  'insecure-url' | 'redirect-refused' | 'http-error' | 'fetch-error' | 'archive-budget' | 'request-budget' |
  'challenged';

export interface OutcomeEditionCandidate {
  language: OutcomeLanguage;
  sourceUrl: string;
  publishedUrl: string;
  title: string;
}

export interface OutcomeReportCandidate {
  reportId: string;
  registrationNumber: string;
  ownerOrg: string;
  endDate: string;
  reportAvailableOnline: boolean | null;
  editions: OutcomeEditionCandidate[];
}

export interface OutcomeSelection {
  since: string;
  observedAt: string;
  reports: OutcomeReportCandidate[];
  editions: number;
  skipped: Record<string, number>;
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const originAllow = new Set<string>(OUTCOME_ORIGINS);

const GAC_COSTA_RICA_REPORT_ID = 'dfatd-maecd_C0000586';
const GAC_COSTA_RICA_REPORT_URL =
  'https://international.canada.ca/en/global-affairs/consultations/trade/2025-02-15-costa-rica/report';
const GAC_COSTA_RICA_DUPLICATE_REPORT_URLS = new Set([
  `${GAC_COSTA_RICA_REPORT_URL} ${GAC_COSTA_RICA_REPORT_URL}`,
  `${GAC_COSTA_RICA_REPORT_URL}%20${GAC_COSTA_RICA_REPORT_URL}`,
]);

export function outcomeAllowedHost(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && originAllow.has(url.hostname.toLowerCase()) ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** The standing window: closed in the previous or current calendar year. D1 is
 * append-only, so moving the window forward never removes a verified edition. */
export function outcomeWindowStart(observedAt: string) {
  const year = Number(observedAt.slice(0, 4));
  if (!Number.isInteger(year) || year < 2000) throw new Error('Invalid outcome observation time.');
  return `${year - 1}-01-01`;
}

/** Discover current outcome reports from the publisher index. The index supplies
 * every URL; this function never guesses one and never carries a report list. */
export function selectConsultationOutcomes(input: {
  csvText: string;
  dictionaryJson: unknown;
  observedAt: string;
  since?: string;
}): OutcomeSelection {
  const observedAt = new Date(input.observedAt).toISOString();
  const since = input.since ?? outcomeWindowStart(observedAt);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error('Invalid consultation outcome window.');
  const dictionary = readConsultationDictionary(input.dictionaryJson);
  const { header, rows } = parseConsultationCsv(input.csvText.replace(/^\uFEFF/, ''));
  if (!header.includes('report_link_en') || !header.includes('report_link_fr') || !header.includes('end_date')) {
    throw new Error('Consultation index lacks the outcome columns.');
  }
  const skipped = { openOrPlanned: 0, outsideWindow: 0, withoutReportLink: 0, refusedLink: 0 };
  const reports: OutcomeReportCandidate[] = [];
  for (const row of rows) {
    const { facts } = consultationFromRow(row, dictionary, observedAt);
    if (facts.stateAtObservation !== 'closed') { skipped.openOrPlanned++; continue; }
    const endDate = facts.dates.end;
    if (!endDate || endDate < since) { skipped.outsideWindow++; continue; }
    const editions: OutcomeEditionCandidate[] = [];
    for (const language of ['en', 'fr'] as const) {
      const edition = facts.editions[language];
      const report = edition.reportUrl;
      if (!report) continue;
      const sourceUrl = facts.id === GAC_COSTA_RICA_REPORT_ID && language === 'en' &&
        GAC_COSTA_RICA_DUPLICATE_REPORT_URLS.has(report.published.trim())
        ? GAC_COSTA_RICA_REPORT_URL : report.url;
      if (report.kind !== 'official' || !sourceUrl) { skipped.refusedLink++; continue; }
      if (!outcomeAllowedHost(sourceUrl)) { skipped.refusedLink++; continue; }
      if (NON_HTML.test(new URL(sourceUrl).pathname)) { skipped.refusedLink++; continue; }
      editions.push({ language, sourceUrl, publishedUrl: report.published, title: edition.title });
    }
    if (editions.length === 0) { skipped.withoutReportLink++; continue; }
    reports.push({
      reportId: facts.id, registrationNumber: facts.registrationNumber, ownerOrg: facts.ownerOrg,
      endDate, reportAvailableOnline: facts.reportAvailableOnline,
      editions: editions.sort((a, b) => a.language.localeCompare(b.language, 'en')),
    });
  }
  reports.sort((a, b) => a.reportId.localeCompare(b.reportId, 'en'));
  return { since, observedAt, reports, editions: reports.reduce((sum, report) => sum + report.editions.length, 0), skipped };
}

/** Normalize a heading the way the intake contract compares it. */
function normalizeHeading(value: string) {
  return value.replace(/<[^>]*>/g, ' ').replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase().replace(/[ .:]+$/, '');
}

/** Extract only the document language and the publisher's own h1/title text. */
export function outcomeDocument(html: string) {
  const head = html.slice(0, OUTCOME_HEADING_SCAN_BYTES);
  const htmlTag = /<html\b([^>]*)>/i.exec(head);
  const lang = htmlTag ? /\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(htmlTag[1] ?? '') : null;
  const language = lang ? (lang[1] ?? lang[2] ?? lang[3] ?? '').trim().toLowerCase() : '';
  const headings: string[] = [];
  const pattern = /<(h1|title)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
  for (let match = pattern.exec(head); match && headings.length < 8; match = pattern.exec(head)) {
    const text = normalizeHeading(match[2] ?? '');
    if (text) headings.push(text);
  }
  return { language, headings };
}

export class OutcomeFetchError extends Error {
  constructor(readonly status: OutcomeStatus, readonly httpStatus: number | null, detail?: string) {
    super(detail ?? status);
    this.name = 'OutcomeFetchError';
  }
}

/** Reject anything that is not the publisher's outcome report in this language. */
export function validateOutcomeReport(bytes: Uint8Array, mediaType: string, language: OutcomeLanguage) {
  if (mediaType !== 'text/html' && mediaType !== 'application/xhtml+xml') {
    throw new OutcomeFetchError('not-outcome-report', null, `unsupported outcome media type: ${mediaType || 'none'}`);
  }
  const html = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false }).decode(bytes);
  if (html.includes('<noscript') && /we need to verify that you're not a robot/i.test(html.slice(0, 64 * 1024))) {
    throw new OutcomeFetchError('verification-page', null, 'publisher returned a browser verification page');
  }
  const document = outcomeDocument(html);
  if (!(document.language === language || document.language.startsWith(`${language}-`))) {
    throw new OutcomeFetchError('not-outcome-report', null,
      `outcome report language ${document.language || 'unset'} does not match ${language}`);
  }
  if (!document.headings.some(heading => HEADING[language].test(heading))) {
    throw new OutcomeFetchError('not-outcome-report', null,
      `explicit report URL lacks the publisher's outcome title in ${language}`);
  }
  return document.headings.find(heading => HEADING[language].test(heading));
}

interface FetchedEdition {
  status: number; mediaType: string; bytes: Uint8Array<ArrayBuffer>; finalUrl: string;
}

function retryable(error: unknown) {
  return error instanceof TypeError || (error instanceof OutcomeFetchError &&
    (error.status === 'fetch-error' || (error.status === 'http-error' && (error.httpStatus ?? 0) >= 500)));
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** One bounded edition read with hop-by-hop redirects that stay on the allow-list. */
async function fetchEdition(url: string, send: typeof fetch, attempts = 3): Promise<FetchedEdition> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchOnce(url, send);
    } catch (error) {
      if (attempt >= attempts || !retryable(error)) throw error;
      await wait(attempt === 1 ? 250 : 1000);
    }
  }
}

/** A 202 or an AWS WAF challenge is the publisher asking for a browser, not a report. */
function challengeError(response: Response) {
  const challenge = response.headers.get('x-amzn-waf-action') === 'challenge';
  if (response.status !== 202 && !challenge) return null;
  return new OutcomeFetchError('challenged', response.status,
    `publisher returned HTTP ${response.status}${challenge ? ' (AWS WAF challenge)' : ''}; body not parsed as content`);
}

async function readEditionResponse(response: Response) {
  // Never read a challenge body as content and never retry it inside the run.
  const challenged = challengeError(response);
  if (challenged) {
    await response.body?.cancel();
    throw challenged;
  }
  if (response.status !== 200 || !response.body || response.headers.has('content-range')) {
    await response.body?.cancel();
    throw new OutcomeFetchError('http-error', response.status, `publisher returned HTTP ${response.status}`);
  }
  const length = response.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > OUTCOME_EDITION_BYTES)) {
    await response.body.cancel();
    throw new OutcomeFetchError('not-outcome-report', response.status, 'outcome source content length is invalid');
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await readBoundedBody(response.body, OUTCOME_EDITION_BYTES, 'Consultation outcome edition');
  } catch (error) {
    throw new OutcomeFetchError('not-outcome-report', response.status, error instanceof Error ? error.message : 'oversized edition');
  }
  const encoding = response.headers.get('content-encoding');
  if (length !== null && (!encoding || encoding === 'identity') && Number(length) !== bytes.length) {
    throw new OutcomeFetchError('fetch-error', response.status, 'incomplete outcome edition body');
  }
  const mediaType = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  return { status: response.status, mediaType, bytes };
}

async function fetchOnce(url: string, send: typeof fetch): Promise<FetchedEdition> {
  let current = url;
  for (let hop = 0; hop <= OUTCOME_REDIRECTS; hop++) {
    if (!outcomeAllowedHost(current)) throw new OutcomeFetchError('unrecognized-host', null, 'outcome URL is outside the allow-list');
    const response = await send(current, {
      redirect: 'manual', signal: AbortSignal.timeout(OUTCOME_TIMEOUT_MS),
      headers: { 'user-agent': OUTCOME_USER_AGENT, accept: 'text/html,application/xhtml+xml' },
    });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (!location) throw new OutcomeFetchError('redirect-refused', response.status, 'redirect without a location');
      current = new URL(location, current).toString();
      if (!outcomeAllowedHost(current)) throw new OutcomeFetchError('redirect-refused', response.status,
        `redirect outside the allow-list: ${new URL(current).hostname}`);
      continue;
    }
    return { ...await readEditionResponse(response), finalUrl: current };
  }
  throw new OutcomeFetchError('redirect-refused', null, 'outcome source exceeded its redirect bound');
}

export interface OutcomeArchive {
  get(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  put(key: string, body: Uint8Array<ArrayBuffer>, options: {
    onlyIf: { etagDoesNotMatch: string }; sha256: string;
  }): Promise<{ key: string; size: number } | null>;
}

export interface OutcomeEditionState {
  reportId: string;
  language: OutcomeLanguage;
  sourceUrl: string | null;
  status: string;
  bodySha256: string | null;
  bodyBytes: number | null;
  objectKey: string | null;
}

export interface OutcomeAttempt {
  reportId: string;
  language: OutcomeLanguage;
  sourceUrl: string;
  publishedUrl: string;
  status: OutcomeStatus;
  httpStatus: number | null;
  detail: string | null;
  checkedAt: string;
  bytes: number;
  sha256: string | null;
  objectKey: string | null;
  finalUrl: string | null;
  mediaType: string | null;
  reused: boolean;
}

export interface OutcomeAcquisition {
  attempts: OutcomeAttempt[];
  requests: number;
  bytes: number;
  reused: number;
  checks: number;
  coverage: 'complete' | 'degraded';
}

const stateKey = (reportId: string, language: OutcomeLanguage) => `${reportId}|${language}`;
export const outcomeObjectKey = (sha256: string) => `consultations/outcomes/${sha256}.html`;

export async function readConsultationOutcomeState(db: D1Database) {
  const state = new Map<string, OutcomeEditionState>();
  let reportId = '', language = '';
  for (;;) {
    const page = await db.prepare(`SELECT report_id,language,source_url,status,body_sha256,body_bytes,object_key
      FROM consultation_outcome_editions WHERE (report_id,language)>(?,?) ORDER BY report_id,language LIMIT 256`)
      .bind(reportId, language).all<{ report_id: string; language: OutcomeLanguage; source_url: string | null; status: string;
        body_sha256: string | null; body_bytes: number | null; object_key: string | null }>();
    for (const row of page.results) {
      state.set(stateKey(row.report_id, row.language), {
        reportId: row.report_id, language: row.language, sourceUrl: row.source_url, status: row.status,
        bodySha256: row.body_sha256, bodyBytes: row.body_bytes, objectKey: row.object_key,
      });
      reportId = row.report_id;
      language = row.language;
    }
    if (page.results.length < 256) return state;
  }
}

async function archivedOutcome(bucket: OutcomeArchive, state: OutcomeEditionState) {
  if (!state.objectKey || !state.bodySha256 || !state.bodyBytes || !/^[a-f0-9]{64}$/.test(state.bodySha256)) return false;
  const object = await bucket.get(state.objectKey);
  if (!object || object.size !== state.bodyBytes) return false;
  try {
    const bytes = await readBoundedBody(object.body, state.bodyBytes, 'Consultation outcome edition');
    return bytes.byteLength === state.bodyBytes && await textSha256(bytes) === state.bodySha256;
  } catch {
    return false;
  }
}

type AttemptFields = Omit<OutcomeAttempt, 'status' | 'httpStatus' | 'detail' | 'bytes' | 'sha256' | 'objectKey' |
  'finalUrl' | 'mediaType' | 'reused'>;

/** Reuse a previously verified or terminally rejected edition only when the
 * publisher index still names the same URL and the archived original verifies. */
async function reusedAttempt(bucket: OutcomeArchive, prior: Map<string, OutcomeEditionState>,
  candidate: OutcomeEditionCandidate, fields: AttemptFields): Promise<OutcomeAttempt | null> {
  const previous = prior.get(stateKey(fields.reportId, candidate.language));
  if (previous?.sourceUrl !== candidate.sourceUrl) return null;
  if (previous.status === VERIFIED && await archivedOutcome(bucket, previous)) {
    return { ...fields, status: VERIFIED, httpStatus: null, detail: null, bytes: previous.bodyBytes ?? 0,
      sha256: previous.bodySha256, objectKey: previous.objectKey, finalUrl: null, mediaType: null, reused: true };
  }
  if (TERMINAL.has(previous.status)) {
    return { ...fields, status: previous.status as OutcomeStatus, httpStatus: null, detail: null, bytes: 0,
      sha256: null, objectKey: null, finalUrl: null, mediaType: null, reused: true };
  }
  return null;
}

interface RunBudget { requests: number; bytes: number; maxRequests: number; maxBytes: number; stop: OutcomeStatus | null }

function asFetchError(error: unknown) {
  return error instanceof OutcomeFetchError ? error
    : new OutcomeFetchError('fetch-error', null, error instanceof Error ? error.message.slice(0, 200) : 'outcome fetch failed');
}

/** One request per URL per run: reports that share an edition share the capture. */
async function fetchShared(fetched: Map<string, FetchedEdition | OutcomeFetchError>, budget: RunBudget,
  url: string, send: typeof fetch) {
  const cached = fetched.get(url);
  if (cached) return cached;
  if (!budget.stop && budget.requests >= budget.maxRequests) budget.stop = 'request-budget';
  if (!budget.stop && budget.bytes >= budget.maxBytes) budget.stop = 'archive-budget';
  let result: FetchedEdition | OutcomeFetchError;
  if (budget.stop) result = new OutcomeFetchError(budget.stop, null, `outcome ${budget.stop} reached`);
  else {
    budget.requests++;
    try {
      result = await fetchEdition(url, send);
      budget.bytes += result.bytes.length;
    } catch (error) {
      result = asFetchError(error);
    }
  }
  fetched.set(url, result);
  return result;
}

/** Validate, digest and archive one fetched edition. A failed validation never
 * produces an archived object and never touches a verified D1 row. */
async function inspectEdition(bucket: OutcomeArchive, candidate: OutcomeEditionCandidate, result: FetchedEdition | OutcomeFetchError) {
  if (result instanceof OutcomeFetchError) {
    return { status: result.status, httpStatus: result.httpStatus, detail: result.message.slice(0, 500) };
  }
  try {
    validateOutcomeReport(result.bytes, result.mediaType, candidate.language);
    const sha256 = await textSha256(result.bytes);
    const objectKey = outcomeObjectKey(sha256);
    const written = await bucket.put(objectKey, result.bytes, { onlyIf: { etagDoesNotMatch: '*' }, sha256 });
    if (written && (written.key !== objectKey || written.size !== result.bytes.length)) {
      throw new OutcomeFetchError('fetch-error', null, 'invalid outcome archive write receipt');
    }
    if (!written) {
      const stored = await archivedOutcome(bucket, { reportId: '', language: candidate.language, sourceUrl: null,
        status: VERIFIED, bodySha256: sha256, bodyBytes: result.bytes.length, objectKey });
      if (!stored) throw new OutcomeFetchError('fetch-error', null, 'archived outcome object does not match its digest');
    }
    return { status: VERIFIED, httpStatus: result.status, detail: null, bytes: result.bytes.length, sha256, objectKey,
      finalUrl: result.finalUrl, mediaType: result.mediaType };
  } catch (error) {
    const failure = error instanceof OutcomeFetchError ? error
      : new OutcomeFetchError('not-outcome-report', null, error instanceof Error ? error.message.slice(0, 500) : 'outcome validation failed');
    return { status: failure.status, httpStatus: failure.httpStatus, detail: failure.message.slice(0, 500) };
  }
}

/** Acquire the selected editions. Verified or terminally rejected URLs with the
 * same source are reused; transport failures are rechecked on the next run. */
export async function acquireConsultationOutcomes(
  bucket: OutcomeArchive,
  selection: OutcomeSelection,
  prior: Map<string, OutcomeEditionState>,
  options: { send?: typeof fetch; observedAt: string; maxRequests?: number; maxBytes?: number } = { observedAt: selection.observedAt },
): Promise<OutcomeAcquisition> {
  const send = options.send ?? fetch;
  const checkedAt = new Date(options.observedAt).toISOString();
  const budget: RunBudget = { requests: 0, bytes: 0, stop: null,
    maxRequests: options.maxRequests ?? OUTCOME_RUN_REQUESTS, maxBytes: options.maxBytes ?? OUTCOME_RUN_BYTES };
  const fetched = new Map<string, FetchedEdition | OutcomeFetchError>();
  const attempts: OutcomeAttempt[] = [];
  let reused = 0;
  for (const report of selection.reports) {
    for (const candidate of report.editions) {
      const fields: AttemptFields = { reportId: report.reportId, language: candidate.language,
        sourceUrl: candidate.sourceUrl, publishedUrl: candidate.publishedUrl, checkedAt };
      const reuse = await reusedAttempt(bucket, prior, candidate, fields);
      if (reuse) { reused++; attempts.push(reuse); continue; }
      const result = await fetchShared(fetched, budget, candidate.sourceUrl, send);
      attempts.push({ ...fields, bytes: 0, sha256: null, objectKey: null, finalUrl: null, mediaType: null, reused: false,
        ...await inspectEdition(bucket, candidate, result) });
    }
  }
  const acquisitionErrors = new Set(['fetch-error', 'http-error', 'redirect-refused', 'archive-budget', 'request-budget', 'challenged']);
  return { attempts, requests: budget.requests, bytes: budget.bytes, reused, checks: attempts.length - reused,
    coverage: attempts.some(attempt => !attempt.reused && acquisitionErrors.has(attempt.status)) ? 'degraded' : 'complete' };
}

type Counts = { rowsRead: number; rowsWritten: number };
function account(totals: Counts, result: D1Result) {
  totals.rowsRead += result.meta.rows_read;
  totals.rowsWritten += result.meta.rows_written;
}

export interface OutcomePublicationInput {
  catalogueRevision: string;
  catalogueObservedAt: string;
  selection: OutcomeSelection;
  acquisition: OutcomeAcquisition;
}

export interface OutcomePublication {
  runId: string;
  replayed: boolean;
  coverage: 'complete' | 'degraded';
  candidates: number;
  checks: number;
  verified: number;
  reused: number;
  failed: number;
  requests: number;
  bytes: number;
  reports: number;
  editions: number;
  rowsRead: number;
  rowsWritten: number;
}

const chunks = <T>(values: T[], size: number) => {
  const out: T[][] = [];
  for (let index = 0; index < values.length; index += size) out.push(values.slice(index, index + size));
  return out;
};

/** Upsert verified and terminally rejected editions, then reconcile the report
 * rows. Transient failures are recorded per run and never touch a verified edition:
 * a partial run can add evidence but cannot downgrade or delete it. */
export async function publishConsultationOutcomes(
  db: D1Database, input: OutcomePublicationInput,
): Promise<OutcomePublication> {
  const { selection, acquisition } = input;
  const observedAt = new Date(selection.observedAt).toISOString();
  if (acquisition.attempts.length !== selection.editions) {
    throw new Error('Outcome acquisition does not cover the selected editions.');
  }
  const identity = selection.reports.map(report => [report.reportId,
    report.editions.map(edition => [edition.language, edition.sourceUrl]).sort()]).sort();
  const runId = digest(JSON.stringify([observedAt, input.catalogueRevision, input.catalogueObservedAt,
    selection.since, identity]));
  const resultHash = digest(JSON.stringify(acquisition.attempts.map(attempt =>
    [attempt.reportId, attempt.language, attempt.status, attempt.sha256 ?? '', attempt.httpStatus ?? 0,
      attempt.reused ? 1 : 0, attempt.sourceUrl]).sort()));
  const totals: Counts = { rowsRead: 0, rowsWritten: 0 };
  const previously = await db.prepare('SELECT result_hash FROM consultation_outcome_runs WHERE id=?')
    .bind(runId).first<{ result_hash: string }>();
  totals.rowsRead += 1;
  if (previously?.result_hash === resultHash) {
    const summary = await readConsultationOutcomeSummary(db);
    totals.rowsRead += 2;
    return { runId, replayed: true, coverage: acquisition.coverage, candidates: selection.editions,
      checks: acquisition.checks, verified: acquisition.attempts.filter(a => a.status === VERIFIED).length,
      reused: acquisition.reused, failed: acquisition.attempts.filter(a => !a.reused && a.status !== VERIFIED).length,
      requests: acquisition.requests, bytes: acquisition.bytes, reports: summary.reports, editions: summary.editions,
      ...totals };
  }
  const existing = await db.prepare('SELECT report_id,language,status,body_sha256 FROM consultation_outcome_editions')
    .all<{ report_id: string; language: OutcomeLanguage; status: string; body_sha256: string | null }>();
  account(totals, existing);
  const known = new Map(existing.results.map(row =>
    [stateKey(row.report_id, row.language), row.status + ':' + (row.body_sha256 ?? '')]));
  // Terminal assessments are kept so a standing run does not refetch a page the
  // publisher still labels as a report but which is not one.
  const settled = (attempt: OutcomeAttempt) => attempt.status === VERIFIED || TERMINAL.has(attempt.status);
  const upsert = db.prepare(`INSERT INTO consultation_outcome_editions
    (report_id,language,status,published_url,source_url,final_url,media_type,body_sha256,body_bytes,object_key,
     checked_at,catalogue_revision,catalogue_observed_at,detail)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(report_id,language) DO UPDATE SET status=excluded.status,published_url=excluded.published_url,
     source_url=excluded.source_url,final_url=excluded.final_url,media_type=excluded.media_type,
     body_sha256=excluded.body_sha256,body_bytes=excluded.body_bytes,object_key=excluded.object_key,
     checked_at=excluded.checked_at,catalogue_revision=excluded.catalogue_revision,
     catalogue_observed_at=excluded.catalogue_observed_at,detail=excluded.detail
    WHERE excluded.status='verified' OR consultation_outcome_editions.status<>'verified'`);
  const fresh = acquisition.attempts.filter(attempt => settled(attempt) &&
    known.get(stateKey(attempt.reportId, attempt.language)) !== attempt.status + ':' + (attempt.sha256 ?? ''));
  for (const group of chunks(fresh, 40)) {
    const results = await db.batch(group.map(attempt => upsert.bind(attempt.reportId, attempt.language, attempt.status,
      attempt.publishedUrl, attempt.sourceUrl, attempt.finalUrl, attempt.mediaType, attempt.sha256,
      attempt.status === VERIFIED ? attempt.bytes : null, attempt.objectKey, attempt.checkedAt,
      input.catalogueRevision, input.catalogueObservedAt, attempt.detail)));
    for (const result of results) account(totals, result);
  }
  const verifiedRows = await db.prepare(`SELECT report_id,language,body_sha256 FROM consultation_outcome_editions
    WHERE status='verified'`).all<{ report_id: string; language: OutcomeLanguage; body_sha256: string }>();
  account(totals, verifiedRows);
  const byReport = new Map<string, { language: OutcomeLanguage; sha256: string }[]>();
  for (const row of verifiedRows.results) {
    const list = byReport.get(row.report_id) ?? [];
    list.push({ language: row.language, sha256: row.body_sha256 });
    byReport.set(row.report_id, list);
  }
  const reportUpsert = db.prepare(`INSERT INTO consultation_outcome_reports
    (id,source,registration_number,owner_org,report_hash,editions_verified,catalogue_revision,
     catalogue_observed_at,first_observed_at,last_observed_at,last_selected_at)
    VALUES (?,'canada',?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET registration_number=excluded.registration_number,owner_org=excluded.owner_org,
     report_hash=excluded.report_hash,editions_verified=excluded.editions_verified,
     catalogue_revision=excluded.catalogue_revision,catalogue_observed_at=excluded.catalogue_observed_at,
     last_observed_at=excluded.last_observed_at,last_selected_at=excluded.last_selected_at`);
  const reports = selection.reports.filter(report => (byReport.get(report.reportId)?.length ?? 0) > 0);
  for (const group of chunks(reports, 40)) {
    const results = await db.batch(group.map(report => {
      const editions = (byReport.get(report.reportId) ?? []).slice().sort((a, b) => a.language.localeCompare(b.language, 'en'));
      const reportHash = digest(JSON.stringify([report.reportId, editions.map(edition => [edition.language, edition.sha256])]));
      return reportUpsert.bind(report.reportId, report.registrationNumber, report.ownerOrg, reportHash,
        editions.length, input.catalogueRevision, input.catalogueObservedAt, observedAt, observedAt, observedAt);
    }));
    for (const result of results) account(totals, result);
  }
  const attemptUpsert = db.prepare(`INSERT INTO consultation_outcome_attempts
    (run_id,report_id,language,source_url,status,http_status,detail,checked_at)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(run_id,report_id,language) DO UPDATE SET source_url=excluded.source_url,status=excluded.status,
     http_status=excluded.http_status,detail=excluded.detail,checked_at=excluded.checked_at`);
  const attempts = acquisition.attempts.filter(attempt => !attempt.reused);
  for (const group of chunks(attempts, 40)) {
    const results = await db.batch(group.map(attempt => attemptUpsert.bind(runId, attempt.reportId, attempt.language,
      attempt.sourceUrl, attempt.status, attempt.httpStatus, attempt.detail, attempt.checkedAt)));
    for (const result of results) account(totals, result);
  }
  const verified = acquisition.attempts.filter(attempt => attempt.status === VERIFIED).length;
  const failed = acquisition.attempts.filter(attempt => !attempt.reused && attempt.status !== VERIFIED).length;
  account(totals, await db.prepare(`INSERT INTO consultation_outcome_runs
    (id,observed_at,catalogue_revision,catalogue_observed_at,window_start,result_hash,coverage,candidates,
     checks,verified,reused,failed,requests,bytes,committed_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET result_hash=excluded.result_hash,coverage=excluded.coverage,checks=excluded.checks,
     verified=excluded.verified,reused=excluded.reused,failed=excluded.failed,requests=excluded.requests,
     bytes=excluded.bytes,committed_at=excluded.committed_at`)
    .bind(runId, observedAt, input.catalogueRevision, input.catalogueObservedAt, selection.since, resultHash,
      acquisition.coverage, selection.editions, acquisition.checks, verified, acquisition.reused, failed,
      acquisition.requests, acquisition.bytes, new Date().toISOString()).run());
  const summary = await readConsultationOutcomeSummary(db);
  totals.rowsRead += 2;
  return { runId, replayed: false, coverage: acquisition.coverage, candidates: selection.editions,
    checks: acquisition.checks, verified, reused: acquisition.reused, failed,
    requests: acquisition.requests, bytes: acquisition.bytes, reports: summary.reports,
    editions: summary.editions, ...totals };
}

export interface OutcomeSummary {
  reports: number;
  editions: number;
  bilingual: number;
  reportsWithEditions: { reportId: string; languages: string[]; digests: { language: string; sha256: string }[] }[];
}

export async function readConsultationOutcomeSummary(db: D1Database): Promise<OutcomeSummary> {
  const reports = await db.prepare('SELECT COUNT(*) AS n FROM consultation_outcome_reports').first<number>('n');
  const rows = await db.prepare(`SELECT report_id,language,body_sha256 FROM consultation_outcome_editions
    WHERE status='verified' ORDER BY report_id,language`)
    .all<{ report_id: string; language: string; body_sha256: string }>();
  const grouped = new Map<string, { language: string; sha256: string }[]>();
  for (const row of rows.results) {
    const list = grouped.get(row.report_id) ?? [];
    list.push({ language: row.language, sha256: row.body_sha256 });
    grouped.set(row.report_id, list);
  }
  const reportsWithEditions = [...grouped].map(([reportId, digests]) => ({
    reportId, languages: digests.map(entry => entry.language), digests,
  }));
  return {
    reports: Number(reports ?? 0), editions: rows.results.length,
    bilingual: reportsWithEditions.filter(report => report.languages.length === 2).length,
    reportsWithEditions,
  };
}

/** Independent service readback: every verified row has its archived original,
 * and the report rows agree with the edition rows. */
export async function verifyConsultationOutcomes(bucket: OutcomeArchive, db: D1Database) {
  const state = await readConsultationOutcomeState(db);
  const verified = [...state.values()].filter(row => row.status === VERIFIED);
  if (!verified.length) throw new Error('No verified consultation outcome edition is published.');
  for (const row of verified) {
    if (!await archivedOutcome(bucket, row)) {
      throw new Error(`Consultation outcome archive mismatch: ${row.reportId}/${row.language}`);
    }
  }
  const summary = await readConsultationOutcomeSummary(db);
  if (summary.editions !== verified.length) throw new Error('Outcome summary does not match its archived editions.');
  if (summary.reports !== new Set(verified.map(row => row.reportId)).size) {
    throw new Error('Outcome report rows do not match their editions.');
  }
  return summary;
}
