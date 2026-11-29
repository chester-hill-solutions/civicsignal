import { gazetteExtraRecordId, isAugust2015ElectionExtra, isGazetteExtraCitationForIssue, type GazetteExtraEdition, type GazetteExtraIssueKey } from '../../src/corpora/gazette-extra';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import type { GazetteExtraArticle } from './gazette-current';
import { gazetteDescriptionMatchesIssue } from './gazette-source';

const ORIGIN = 'https://gazette.gc.ca';
const MAX_BYTES = 2 * 1024 * 1024;
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_FR = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

export interface GazetteExtraPdfEvidence {
  url: string; sha256: string; bytes: number; issueDate: string; volume: number; extraNumber: number;
  part: 'I' | 'II'; englishDate: string; frenchDate: string; validation: 'publisher-bilingual-masthead';
  registrations?: Record<'en' | 'fr', string[]>;
}

function textValue(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (raw, entity: string) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : raw;
    }
    const values: Record<string, string> = { nbsp: ' ', amp: '&', apos: "'", quot: '"', eacute: 'é', egrave: 'è',
      ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', ccedil: 'ç', oelig: 'œ', rsquo: '’', mdash: '—', ndash: '–' };
    return values[entity.toLowerCase()] ?? raw;
  }).replace(/\s+/gu, ' ').trim();
}

function issueHeading(title: string, key: GazetteExtraIssueKey): boolean {
  const escapedPart = key.part === 'I' ? '(?:I|1)' : '(?:II|2)';
  const pattern = key.language === 'en'
    ? new RegExp(`^Canada Gazette, Part ${escapedPart}, (?:Extra,? )?Volume ${key.volume}, (?:Extra )?Number ${key.extraNumber}(?:\\s|:|$)`, 'iu')
    : new RegExp(`^La Gazette du Canada, Partie ${escapedPart}, (?:édition spéciale,? )?volume ${key.volume}, (?:édition spéciale )?numéro ${key.extraNumber}(?:\\s|:|$)`, 'iu');
  return pattern.test(title);
}

function shortExtraMasthead(title: string, key: GazetteExtraIssueKey): boolean {
  const prefix = key.language === 'en' ? '(?:Canada Gazette,\\s+)?Extra' : '(?:La Gazette du Canada,\\s+)?Édition spéciale';
  return new RegExp('^' + prefix + '\\s+Vol\\.\\s*' + key.volume + ',\\s*No\\.?\\s*' + key.extraNumber + '$', 'iu').test(title);
}

function registration(title: string, key: GazetteExtraIssueKey): { number?: string; token?: string; title: string } {
  if (key.part !== 'II') return { title };
  const pattern = key.language === 'en' ? /\b(SOR|SI)\s*\/\s*(\d{4})\s*-\s*([1-9]\d*)\b/iu : /\b(DORS|TR)\s*\/\s*(\d{4})\s*-\s*([1-9]\d*)\b/iu;
  const match = pattern.exec(title);
  const issueYear = Number(key.issueDate.slice(0, 4));
  const registrationYear = Number(match?.[2]);
  if (!match || (registrationYear !== issueYear && registrationYear !== issueYear - 1)) {
    throw new Error('Gazette Part II extra lacks a registration number for its issue year or the preceding year.');
  }
  const prefix = match[1]?.toUpperCase();
  const suffix = match[3];
  if (!prefix || !suffix) throw new Error('Gazette extra registration identity is incomplete.');
  const number = `${prefix}/${match[2]}-${suffix}`;
  const token = `${prefix === 'SI' || prefix === 'TR' ? 'si' : 'sor'}-${suffix}`;
  return { number, token, title: title.replace(new RegExp(`\\s*[:：]?\\s*${prefix}\\s*\\/\\s*${match[2]}\\s*-\\s*${suffix}\\s*$`, 'iu'), '').trim() };
}

function isVerifiedPdfEvidence(citationUrl: string, expected: GazetteExtraIssueKey,
  evidence?: GazetteExtraPdfEvidence): boolean {
  if (!evidence) return false;
  try {
    const url = new URL(evidence.url);
    return url.origin === ORIGIN && url.pathname ===
      `/rp-pr/p${expected.part === 'I' ? '1' : '2'}/${expected.issueDate.slice(0, 4)}/${expected.issueDate}-x${expected.extraNumber}/pdf/g${expected.part === 'I' ? '1' : '2'}-${expected.volume}x${expected.extraNumber}.pdf` &&
      evidence.part === expected.part && evidence.issueDate === expected.issueDate && evidence.volume === expected.volume &&
      evidence.extraNumber === expected.extraNumber && evidence.validation === 'publisher-bilingual-masthead' &&
      /^[a-f0-9]{64}$/u.test(evidence.sha256) && evidence.bytes > 0 && !!citationUrl;
  } catch { return false; }
}

export function parseGazetteExtraEdition(html: string, expected: GazetteExtraIssueKey, citationUrl: string,
  pdfEvidence?: GazetteExtraPdfEvidence): GazetteExtraEdition {
  const metadata = readExtraPageMetadata(html);
  const url = validateExtraPageMetadata(metadata, expected, citationUrl, pdfEvidence);
  const shortHeading = shortExtraMasthead(metadata.visible, expected);
  const useRegistrationBlock = expected.part === 'II' && shortHeading && !!metadata.registrationBlock &&
    !/\b(?:SOR|DORS|SI|TR)\s*\//iu.test(metadata.pageTitle);
  const parsed = registration(useRegistrationBlock ? metadata.registrationBlock : shortHeading ? metadata.pageTitle : metadata.visible, expected);
  const instrumentTitle = useRegistrationBlock ? metadata.articleHeading : parsed.title;
  const title = expected.part === 'II' ? (instrumentTitle || metadata.pageTitle)
    : (shortHeading || hasFrenchElectionMastheadError(expected)) ? metadata.articleSubject || metadata.articleHeading : metadata.visible;
  if (!title) throw new Error('Gazette extra page has an empty title.');
  const record = { ...expected, editionType: 'extra' as const,
    id: gazetteExtraRecordId(expected, parsed.token ?? 'extra-issue'),
    kind: expected.part === 'II' ? 'instrument' as const : 'notice' as const,
    title, citationUrl: url.href, ...(parsed.number ? { registrationNumber: parsed.number } : {}) };
  const records = [record];
  if (isAugust2015ElectionExtra(expected)) {
    records.push({ ...record, id: gazetteExtraRecordId(expected, 'e22'),
      title: electionWithdrawalTitle(html, expected.language), citationUrl: `${url.href}#e22` });
  }
  return { ...expected, records };
}

function electionWithdrawalTitle(html: string, language: GazetteExtraIssueKey['language']): string {
  const withdrawal = /<h2\b[^>]*\bid=["']e22["'][^>]*>[^<]*<\/h2>\s*<h3\b[^>]*>[^<]*<\/h3>\s*<h4\b[^>]*>\s*<cite>([^<]+)<\/cite>\s*<\/h4>/iu.exec(html)?.[1];
  const title = textValue(withdrawal ?? '');
  const expected = language === 'en' ? 'Withdrawal of Three By-election Writs' : 'Retrait de trois brefs pour des élections partielles';
  if (title !== expected) throw new Error('The Gazette extra does not confirm its separately linked withdrawal notice.');
  return title;
}

function hasFrenchElectionMastheadError(key: GazetteExtraIssueKey): boolean {
  return key.part === 'I' && key.language === 'fr' && key.issueDate === '2015-11-06' && key.volume === 149 && key.extraNumber === 9;
}

function readExtraPageMetadata(html: string) {
  let language = '';
  let title = '';
  let heading = '';
  let issued = '';
  let description = '';
  let articleHeading = '';
  let articleSubject = '';
  let registrationBlock = '';
  let paragraph = '';
  let afterRegistrationLabel = false;
  let headingEnded = false;
  let articleHeadingFound = false;
  let readingArticleHeading = false;
  let readingArticleSubject = false;
  const rewriter = new HTMLRewriter() as HTMLRewriter & { transform(input: string): string };
  rewriter.on('html', { element(node) { language = node.getAttribute('lang') ?? ''; } });
  rewriter.on('head title', { text(chunk) { title += chunk.text; } });
  rewriter.on('h1', {
    element(node) { node.onEndTag(() => { headingEnded = true; }); },
    text(chunk) { heading += chunk.text; },
  });
  rewriter.on('main h2', {
    element(node) {
      if (!headingEnded || articleHeadingFound) return;
      articleHeadingFound = true;
      readingArticleHeading = true;
      node.onEndTag(() => { readingArticleHeading = false; });
    },
    text(chunk) { if (readingArticleHeading) articleHeading += chunk.text; },
  });
  rewriter.on('main h4 cite', {
    element(node) {
      if (!headingEnded || articleSubject) return;
      readingArticleSubject = true;
      node.onEndTag(() => { readingArticleSubject = false; });
    },
    text(chunk) { if (readingArticleSubject) articleSubject += chunk.text; },
  });
  rewriter.on('main p', {
    element(node) {
      if (registrationBlock) return;
      paragraph = '';
      node.onEndTag(() => {
        const value = textValue(paragraph);
        const printed = value.replace(/^(?:Registration|Enregistrement)\s+/iu, '');
        if ((afterRegistrationLabel || printed !== value) && /^(?:SOR|DORS|SI|TR)\s*\//iu.test(printed)) {
          registrationBlock = printed;
        }
        afterRegistrationLabel = /^(?:Registration|Enregistrement)$/iu.test(value);
      });
    },
    text(chunk) { if (!registrationBlock) paragraph += chunk.text; },
  });
  rewriter.on('main p br', { element() { if (!registrationBlock) paragraph += ' '; } });
  rewriter.on('meta[name="dcterms.issued"]', { element(node) { issued = node.getAttribute('content') ?? ''; } });
  rewriter.on('meta[name="dcterms.description"]', { element(node) { description = node.getAttribute('content') ?? ''; } });
  rewriter.transform(html);
  return { language, pageTitle: textValue(title), visible: textValue(heading), articleHeading: textValue(articleHeading),
    articleSubject: textValue(articleSubject), registrationBlock, issued, description };
}

function validateExtraPageMetadata(metadata: ReturnType<typeof readExtraPageMetadata>, expected: GazetteExtraIssueKey,
  citationUrl: string, pdfEvidence?: GazetteExtraPdfEvidence): URL {
  const expectedLanguage = expected.language === 'en' ? /^en(?:-|$)/iu : /^fr(?:-|$)/iu;
  const url = new URL(citationUrl);
  const shortHeadingMatches = shortExtraMasthead(metadata.visible, expected) && (expected.part === 'I'
    ? shortExtraMasthead(metadata.pageTitle, expected)
    : gazetteDescriptionMatchesIssue(metadata.description, { ...expected, issueNumber: expected.extraNumber }));
  const electionMastheadMatches = hasFrenchElectionMastheadError(expected) &&
    issueHeading(metadata.visible, { ...expected, extraNumber: 44 }) &&
    gazetteDescriptionMatchesIssue(metadata.description, { ...expected, issueNumber: expected.extraNumber }) &&
    isVerifiedPdfEvidence(citationUrl, expected, pdfEvidence);
  const headingMatches = issueHeading(metadata.pageTitle, expected) || issueHeading(metadata.visible, expected) ||
    shortHeadingMatches || electionMastheadMatches;
  if (!expectedLanguage.test(metadata.language) || (metadata.issued !== expected.issueDate &&
      !isVerifiedPdfEvidence(citationUrl, expected, pdfEvidence)) || !headingMatches ||
      !isGazetteExtraCitationForIssue(citationUrl, expected) || url.origin !== ORIGIN) {
    throw new Error(`Gazette extra page metadata mismatch (lang=${metadata.language || 'missing'}, date=${metadata.issued || 'missing'}, title=${metadata.pageTitle}).`);
  }
  if (expected.part === 'I' && !isPartOneExtra(metadata.pageTitle, citationUrl, expected)) {
    throw new Error('Gazette Part I page does not identify itself as an extra edition.');
  }
  return url;
}

function isPartOneExtra(pageTitle: string, citationUrl: string, expected: GazetteExtraIssueKey): boolean {
  const visibleLabel = expected.language === 'en' ? /\bextra\b/iu.test(pageTitle) : /édition spéciale/iu.test(pageTitle);
  return visibleLabel || isGazetteExtraCitationForIssue(citationUrl, expected);
}

async function readBounded(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) throw new Error('Gazette extra response exceeded its byte limit.');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

function normalizedPdfText(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/\s+/gu, ' ').toLocaleLowerCase('en-CA');
}

export function validateGazetteExtraPdfText(text: string, key: GazetteExtraIssueKey): { englishDate: string; frenchDate: string } {
  const normalized = normalizedPdfText(text);
  const [year, month, day] = key.issueDate.split('-').map(Number);
  const englishDate = `${MONTHS_EN[(month ?? 1) - 1]} ${day}, ${year}`;
  const frenchMonth = MONTHS_FR[(month ?? 1) - 1];
  const frenchDates = day === 1 ? [`1er ${frenchMonth} ${year}`, `1 ${frenchMonth} ${year}`] : [`${day} ${frenchMonth} ${year}`];
  const frenchDate = frenchDates.find((date) => new RegExp('\\b' + normalizedPdfText(date) + '\\b', 'u').test(normalized));
  const englishPart = key.part === 'I' ? ['part i', 'part 1'] : ['part ii', 'part 2'];
  const frenchPart = key.part === 'I' ? ['partie i', 'partie 1'] : ['partie ii', 'partie 2'];
  const englishMasthead = new RegExp(`extra\\s+vol\\.?\\s*${key.volume}\\s*,\\s*no\\.?\\s*${key.extraNumber}`, 'iu');
  const frenchMasthead = new RegExp(`edition speciale\\s+vol\\.?\\s*${key.volume}\\s*,\\s*no\\s*${key.extraNumber}`, 'iu');
  if (!normalized.includes('canada gazette') || !normalized.includes('gazette du canada') ||
      !englishPart.some((part) => normalized.includes(part)) || !frenchPart.some((part) => normalized.includes(part)) ||
      !englishMasthead.test(normalized) || !frenchMasthead.test(normalized) ||
      !normalized.includes(englishDate.toLocaleLowerCase('en-CA')) || !frenchDate) {
    throw new Error('Official Gazette extra PDF does not confirm the bilingual issue date, part, volume and extra number.');
  }
  return { englishDate, frenchDate };
}

function bilingualPdfRegistrations(text: string): NonNullable<GazetteExtraPdfEvidence['registrations']> {
  const headers = /^\s*Registration[ \t]+Enregistrement[ \t]*\r?\n[ \t]*(SOR|SI)\/(\d{4}-[1-9]\d*)\b[^\r\n]*?\b(DORS|TR)\/(\d{4}-[1-9]\d*)\b/gmu;
  const en = new Set<string>();
  const fr = new Set<string>();
  for (const match of text.matchAll(headers)) {
    if (match[2] !== match[4] || (match[1] === 'SOR' ? match[3] !== 'DORS' : match[3] !== 'TR')) {
      throw new Error('Gazette shared PDF has inconsistent bilingual registration headers.');
    }
    en.add(`${match[1]}/${match[2]}`);
    fr.add(`${match[3]}/${match[4]}`);
  }
  if (!en.size) throw new Error('Gazette shared PDF lacks printed bilingual registration headers.');
  return { en: [...en], fr: [...fr] };
}

export function inspectGazetteExtraPdf(bytes: Uint8Array, key: GazetteExtraIssueKey, pdfUrl: string, grouped = false): GazetteExtraPdfEvidence {
  const url = new URL(pdfUrl);
  const expectedPath = `/rp-pr/p${key.part === 'I' ? '1' : '2'}/${key.issueDate.slice(0, 4)}/${key.issueDate}-x${key.extraNumber}/pdf/g${key.part === 'I' ? '1' : '2'}-${key.volume}x${key.extraNumber}.pdf`;
  if (url.origin !== ORIGIN || url.pathname !== expectedPath || url.search || url.hash || bytes.byteLength > MAX_BYTES) {
    throw new Error('Gazette extra PDF was not the exact publisher-listed issue file or exceeded the byte limit.');
  }
  const pdf = Buffer.from(bytes);
  if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-')) || !pdf.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')) {
    throw new Error('Gazette extra PDF did not contain a complete publisher file.');
  }
  const text = execFileSync('pdftotext', [...(grouped ? [] : ['-f', '1', '-l', '1']), '-layout', '-', '-'], {
    input: pdf, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 30_000,
  });
  const dates = validateGazetteExtraPdfText(text.split('\f', 1)[0] ?? '', key);
  return { url: url.href, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength,
    ...key, ...dates, validation: 'publisher-bilingual-masthead', ...(grouped ? { registrations: bilingualPdfRegistrations(text) } : {}) };
}

export async function fetchGazetteExtraPdf(key: GazetteExtraIssueKey, pdfUrl: string, send: typeof fetch,
  grouped = false): Promise<GazetteExtraPdfEvidence> {
  const url = new URL(pdfUrl);
  const expectedPath = `/rp-pr/p${key.part === 'I' ? '1' : '2'}/${key.issueDate.slice(0, 4)}/${key.issueDate}-x${key.extraNumber}/pdf/g${key.part === 'I' ? '1' : '2'}-${key.volume}x${key.extraNumber}.pdf`;
  if (url.origin !== ORIGIN || url.pathname !== expectedPath || url.search || url.hash) throw new Error('Gazette extra PDF was not the exact publisher-listed issue file.');
  const response = await send(url, { headers: { Accept: 'application/pdf' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  const media = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!response.ok || media !== 'application/pdf' || !response.body) {
    await response.body?.cancel();
    throw new Error(`Unexpected Gazette extra PDF response (HTTP ${response.status}, ${media ?? 'missing content type'}).`);
  }
  const bytes = await readBounded(response.body);
  return inspectGazetteExtraPdf(bytes, key, url.href, grouped);
}

/** Fetch the publisher-listed extra HTML page and use its annual-listed PDF only to resolve a conflicting issue date. */
export async function fetchGazetteExtraEdition(expected: GazetteExtraIssueKey, officialListingUrl: string,
  send: typeof fetch = fetch, officialPdfUrl?: string): Promise<{ edition: GazetteExtraEdition; htmlIssuedAt: string; pdfEvidence?: GazetteExtraPdfEvidence }> {
  const url = validateExtraHtmlUrl(officialListingUrl, expected);
  const html = await fetchExtraHtml(url, send);
  const issued = issuedDateFromHtml(html);
  if (issued === expected.issueDate && !hasFrenchElectionMastheadError(expected)) {
    return { edition: parseGazetteExtraEdition(html, expected, url.href), htmlIssuedAt: issued };
  }
  const pdfEvidence = await resolveExtraDateConflict(expected, issued, officialPdfUrl, send);
  return { edition: parseGazetteExtraEdition(html, expected, url.href, pdfEvidence), htmlIssuedAt: issued, pdfEvidence };
}

export function parseGazetteExtraArticle(html: string, key: GazetteExtraIssueKey, article: GazetteExtraArticle, pdfEvidence: GazetteExtraPdfEvidence) {
  const record = parseGazetteExtraEdition(html, key, article.url, pdfEvidence).records[0];
  if (!record || record.registrationNumber !== article.registrationNumber) {
    throw new Error(`Gazette extra article does not confirm registration ${article.registrationNumber}.`);
  }
  return record;
}

export function verifyGazetteExtraArticleSet(key: GazetteExtraIssueKey, articles: GazetteExtraArticle[], pdf: GazetteExtraPdfEvidence) {
  const printed = pdf.registrations?.[key.language];
  const listed = articles.map(({ registrationNumber }) => registrationNumber);
  if (!printed || printed.length !== listed.length || !printed.every((registration) => listed.includes(registration))) {
    throw new Error(`Gazette extra PDF and ${key.language} annual listing disagree on the instrument registrations.`);
  }
}

export async function fetchGazetteExtraArticles(key: GazetteExtraIssueKey, articles: GazetteExtraArticle[],
  pdfEvidence: GazetteExtraPdfEvidence, send: typeof fetch) {
  verifyGazetteExtraArticleSet(key, articles, pdfEvidence);
  const records: GazetteExtraEdition['records'] = [];
  const articleEvidence: Array<GazetteExtraArticle & { htmlIssuedAt: string }> = [];
  for (const article of articles) {
    try {
      const html = await fetchExtraHtml(validateExtraHtmlUrl(article.url, key), send);
      records.push(parseGazetteExtraArticle(html, key, article, pdfEvidence));
      articleEvidence.push({ ...article, htmlIssuedAt: issuedDateFromHtml(html) });
    } catch (error) {
      throw new Error(`${article.url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { edition: { ...key, records }, articles: articleEvidence };
}

function validateExtraHtmlUrl(rawUrl: string, expected: GazetteExtraIssueKey): URL {
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw new Error('Gazette extra listing URL is invalid.'); }
  const code = expected.language === 'en' ? 'eng' : 'fra';
  const prefix = `/rp-pr/p${expected.part === 'I' ? '1' : '2'}/${expected.issueDate.slice(0, 4)}/${expected.issueDate}-x${expected.extraNumber}/html/`;
  if (url.origin !== ORIGIN || url.search || !url.pathname.startsWith(prefix) || !url.pathname.endsWith(`-${code}.html`) ||
      /\/index-(?:eng|fra)\.html$/u.test(url.pathname)) throw new Error('Gazette extra URL is not the publisher-listed issue/language target.');
  return url;
}

async function fetchExtraHtml(url: URL, send: typeof fetch): Promise<string> {
  const response = await send(url, { headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  const media = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!response.ok || media !== 'text/html' || !response.body) {
    await response.body?.cancel();
    throw new Error(`Unexpected Gazette extra response (HTTP ${response.status}, ${media ?? 'missing content type'}).`);
  }
  const bytes = await readBounded(response.body);
  if (!bytes.length) throw new Error('Gazette extra response was empty.');
  return new TextDecoder('utf-8').decode(bytes);
}

function issuedDateFromHtml(html: string): string {
  let issued = '';
  const metadata = new HTMLRewriter() as HTMLRewriter & { transform(input: string): string };
  metadata.on('meta[name="dcterms.issued"]', { element(node) { issued = node.getAttribute('content') ?? ''; } });
  metadata.transform(html);
  return issued;
}

async function resolveExtraDateConflict(expected: GazetteExtraIssueKey, issued: string,
  officialPdfUrl: string | undefined, send: typeof fetch): Promise<GazetteExtraPdfEvidence> {
  if (!officialPdfUrl) throw new Error(`Gazette extra HTML date ${issued || 'missing'} disagrees with annual listing date ${expected.issueDate}; no official issue PDF link is listed.`);
  return fetchGazetteExtraPdf(expected, officialPdfUrl, send);
}
