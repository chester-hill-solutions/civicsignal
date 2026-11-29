import type { GazetteEdition, GazetteIssueKey, GazetteRecord } from '../../src/corpora/gazette';
import { GazetteIssueSchema, gazetteRecordId, isGazetteIssueSupported } from '../../src/corpora/gazette';

const GAZETTE = 'https://gazette.gc.ca';
const MAX_INDEX_BYTES = 2 * 1024 * 1024;
const MAX_ARTICLE_BYTES = 2 * 1024 * 1024;
// These first-party English article pages were directly checked for their
// published language, issue identity, date, and registration number after the
// June 3, 2026 English index linked its English labels to French pages.
const VERIFIED_ENGLISH_ARTICLES: Readonly<Record<string, string>> = Object.freeze(Object.fromEntries(
  [82, 83, 84, 85, 86, 87, 88].map((number) => [
    `sor-${number}`, `/rp-pr/p2/2026/2026-06-03/html/sor-dors${number}-eng.html`,
  ]),
));
function assertSupportedIssue(key: GazetteIssueKey, allowDynamic = false): void {
  GazetteIssueSchema.parse({ part: key.part, language: key.language, issueDate: key.issueDate,
    volume: key.volume, issueNumber: key.issueNumber });
  if (!allowDynamic && !isGazetteIssueSupported(key)) throw new Error('Gazette source is bounded to the configured April 2026 issues.');
}

export function gazetteIssueUrl(key: GazetteIssueKey, allowDynamic = false): URL {
  assertSupportedIssue(key, allowDynamic);
  const language = key.language === 'en' ? 'eng' : 'fra';
  return new URL(`/rp-pr/p${key.part === 'I' ? '1' : '2'}/${key.issueDate.slice(0, 4)}/${key.issueDate}/html/index-${language}.html`, GAZETTE);
}

function normalizedText(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/giu, (raw, entity: string) => {
    if (entity[0] === '#') {
      const hex = entity[1]?.toLowerCase() === 'x';
      const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : raw;
    }
    const named: Record<string, string> = {
      amp: '&', apos: "'", gt: '>', lt: '<', quot: '"', nbsp: ' ', mdash: '—', ndash: '–',
      lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…',
      eacute: 'é', egrave: 'è', ecirc: 'ê', euml: 'ë', agrave: 'à', acirc: 'â', ccedil: 'ç',
      icirc: 'î', iuml: 'ï', ocirc: 'ô', ugrave: 'ù', ucirc: 'û', uuml: 'ü', oelig: 'œ',
    };
    return named[entity.toLowerCase()] ?? raw;
  }).replace(/\s+/gu, ' ').trim();
}

export function matchesPublishedDate(value: string, key: Pick<GazetteIssueKey, 'language' | 'issueDate'>): boolean {
  const locale = key.language === 'fr' ? 'fr-CA' : 'en-CA';
  const [year, month, day] = key.issueDate.split('-').map(Number);
  if (!year || !month || !day) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  const expected = new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(date).toLocaleLowerCase(locale);
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(date).toLocaleLowerCase(locale);
  let actual = normalizedText(value).toLocaleLowerCase(locale).replace(/^le\s+/u, '').replace(/\s+,/gu, ',');
  if (actual.startsWith(weekday + ' ') || actual.startsWith(weekday + ', ')) {
    actual = actual.slice(weekday.length).replace(/^,?\s+(?:le\s+)?/u, '');
  }
  if (key.language === 'fr') actual = actual.replace(/^(\d{1,2})er\s/u, '$1 ');
  return actual === normalizedText(expected);
}

function parseIssueHeading(value: string, key: GazetteIssueKey): boolean {
  const text = normalizedText(value);
  if (key.language === 'en') {
    const pattern = key.part === 'I'
      ? /^Canada Gazette\s*, Part (?:I|1), Volume (\d+), Number (\d+):\s*Index$/iu
      : /^Canada Gazette\s*, Part (?:II|2), Volume (\d+), Number (\d+):\s*Index$/iu;
    const match = pattern.exec(text);
    return !!match && Number(match[1]) === key.volume && Number(match[2]) === key.issueNumber;
  }
  const part = key.part === 'I' ? '(?:I|1)' : '(?:II|2)';
  const pattern = new RegExp(`^La Gazette du Canada, Partie ${part}, volume (\\d+), numéro (\\d+)\\s*:\\s*Index$`, 'iu');
  const match = pattern.exec(text);
  return !!match && Number(match[1]) === key.volume && Number(match[2]) === key.issueNumber;
}

export function gazetteDescriptionMatchesIssue(description: string, key: GazetteIssueKey): boolean {
  const format = key.language === 'en'
    ? /^(.+), Part ([12]), Volume (\d+), Number (\d+), Canada Gazette$/iu
    : /^(.+), Partie ([12]), Volume (\d+), numéro (\d+), Gazette du Canada$/iu;
  const match = format.exec(normalizedText(description));
  return !!match?.[1] && match[2] === (key.part === 'I' ? '1' : '2') &&
    Number(match[3]) === key.volume && Number(match[4]) === key.issueNumber && matchesPublishedDate(match[1], key);
}

const translatedMastheads: Readonly<Record<string, Pick<GazetteIssueKey, 'volume' | 'issueNumber' | 'language'>>> = {
  '2015-07-25': { volume: 149, issueNumber: 30, language: 'fr' },
  '2015-12-19': { volume: 149, issueNumber: 51, language: 'fr' },
  '2016-06-04': { volume: 150, issueNumber: 23, language: 'en' },
  '2016-12-31': { volume: 150, issueNumber: 53, language: 'fr' },
};

interface GazetteIndexMetadata {
  language: string;
  title: string;
  heading: string;
  dateText: string;
  description: string;
  issued: string;
}

function legacyIssueHeadingMatches({ title, heading, dateText, description, issued }: GazetteIndexMetadata, key: GazetteIssueKey): boolean {
  const legacyTitle = key.language === 'en' ? 'Canada Gazette – Index' : 'Gazette du Canada – Index';
  if (normalizedText(title) !== legacyTitle || issued !== key.issueDate || !gazetteDescriptionMatchesIssue(description, key)) return false;
  if (key.part === 'I') return legacyPartOneMastheadMatches(normalizedText(heading), normalizedText(dateText), key);
  const masthead = /^Vol\.\s+(\d+),\s+No\.?\s+(\d+)\s+[—–]\s+(.+)$/iu.exec(normalizedText(dateText));
  return normalizedText(heading) === 'INDEX' && Number(masthead?.[1]) === key.volume && Number(masthead?.[2]) === key.issueNumber &&
    !!masthead?.[3] && matchesPublishedDate(masthead[3], key);
}

function legacyPartOneMastheadMatches(issueLabel: string, printedDate: string, key: GazetteIssueKey): boolean {
  const previouslyPublished = key.language === 'en' ? 'This notice was previously published.' : 'Cet avis a déjà été publié.';
  const oppositeKey = { ...key, language: key.language === 'en' ? 'fr' : 'en' } as const;
  // These originals have a translated masthead. The title, description and issue date still match their edition.
  const translated = translatedMastheads[key.issueDate];
  if (translated?.volume === key.volume && translated.issueNumber === key.issueNumber && translated.language === key.language &&
      parseIssueHeading(issueLabel, oppositeKey) && matchesPublishedDate(printedDate, oppositeKey)) return true;
  return (parseIssueHeading(issueLabel, key) && (printedDate === previouslyPublished ||
    (key.language === 'en' && /^Mai\s/u.test(printedDate) && matchesPublishedDate(printedDate.replace(/^Mai\s/u, 'May '), key)))) ||
    (/:\s*titre$/u.test(issueLabel) && parseIssueHeading(issueLabel.replace(/:\s*titre$/u, ': Index'), key) && matchesPublishedDate(printedDate, key));
}

function validateGazetteIndex(metadata: GazetteIndexMetadata, expected: GazetteIssueKey): void {
  const { language, title, heading, dateText } = metadata;
  const visibleHeading = normalizedText(heading || title.replace(/\s*[-–|].*$/u, ''));
  const issueHeading = [title, heading].some((value) => parseIssueHeading(normalizedText(value), expected));
  const issueMetadataMatches = (issueHeading && matchesPublishedDate(dateText, expected)) || legacyIssueHeadingMatches(metadata, expected);
  if ((language && !language.toLowerCase().startsWith(expected.language)) || !issueMetadataMatches || !visibleHeading) {
    throw new Error(`Gazette index metadata mismatch (lang=${language || 'missing'}, heading=${normalizedText(heading)}, date=${normalizedText(dateText)}).`);
  }
}

function citationPath(href: string, key: GazetteIssueKey, base: URL): URL | undefined {
  let url: URL;
  try { url = new URL(href, base); } catch { return undefined; }
  if (url.origin !== GAZETTE || url.search) return undefined;
  const prefix = `/rp-pr/p${key.part === 'I' ? '1' : '2'}/${key.issueDate.slice(0, 4)}/${key.issueDate}/html/`;
  if (!url.pathname.startsWith(prefix) || /\/index-(?:eng|fra)\.html$/u.test(url.pathname)) return undefined;
  const file = url.pathname.slice(prefix.length);
  if (!/^[a-z0-9][a-z0-9-]*-(?:eng|fra)\.html$/iu.test(file) ||
      !file.endsWith(`-${key.language === 'en' ? 'eng' : 'fra'}.html`) ||
      (key.part === 'I' ? !url.hash && !/^reg\d+-(?:eng|fra)\.html$/iu.test(file) : !!url.hash)) return undefined;
  return url;
}

function sourceToken(url: URL): string {
  const file = (url.pathname.split('/').pop() ?? '').replace(/-(?:eng|fra)(?=\.html$)/u, '').replace(/\.html$/u, '');
  const registration = /^(?:sor|si)-dors?(\d+)$|^(?:sor|si)-(\d+)-/iu.exec(file);
  return registration
    ? `sor-${registration[1] ?? registration[2]}`
    : `${file}${url.hash ? `-${url.hash.slice(1)}` : ''}`;
}

function recoveredEnglishArticle(key: GazetteIssueKey, token: string): URL | undefined {
  if (key.part !== 'II' || key.language !== 'en' || key.issueDate !== '2026-06-03' ||
      key.volume !== 160 || key.issueNumber !== 11) return undefined;
  const path = VERIFIED_ENGLISH_ARTICLES[token];
  return path ? new URL(path, GAZETTE) : undefined;
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) throw new Error('Gazette article response had no body.');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new Error('Gazette article response exceeded its byte limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8').decode(bytes);
}

async function validateRecoveredEnglishArticle(url: URL, expected: GazetteIssueKey, token: string,
  send: typeof fetch): Promise<void> {
  const response = await send(url, {
    headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15_000),
  });
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!response.ok || contentType !== 'text/html') {
    await response.body?.cancel();
    throw new Error(`Unexpected recovered Gazette article response (HTTP ${response.status}, ${contentType || 'missing content type'}).`);
  }
  const html = await readBoundedText(response, MAX_ARTICLE_BYTES);
  let language = '';
  let title = '';
  let issueHeading = '';
  let issued = '';
  const rewriter = new HTMLRewriter() as HTMLRewriter & { transform(input: string): string };
  rewriter.on('html', { element(node) { language = node.getAttribute('lang') ?? ''; } });
  rewriter.on('head title', { text(chunk) { title += chunk.text; } });
  rewriter.on('h1', { text(chunk) { title += ` ${chunk.text}`; } });
  rewriter.on('p', { text(chunk) { issueHeading += ` ${chunk.text}`; } });
  rewriter.on('meta[name="dcterms.issued"]', { element(node) { issued = node.getAttribute('content') ?? ''; } });
  rewriter.transform(html);
  const number = token.slice('sor-'.length);
  const registrationNumber = new RegExp(`\\bSOR\\s*\\/\\s*2026\\s*-\\s*${number}\\b`, 'iu');
  if (!/^en(?:-|$)/iu.test(language) || !registrationNumber.test(title) ||
      !issueHeading.toLocaleLowerCase('en-CA').includes('canada gazette, part ii, volume 160, number 11') ||
      issued !== expected.issueDate) {
    throw new Error(`Recovered Gazette article failed English issue/registration validation (${url.href}; lang=${language || 'missing'}, date=${issued || 'missing'}).`);
  }
}

function partTwoMetadata(text: string) {
  const registrationNumber = /\b(SOR|SI|DORS|TR)\s*\/\s*(?:2026|\d{4})\s*-\s*\d+\b/iu.exec(text)?.[0]?.replace(/\s+/gu, '').toUpperCase();
  const date = /\b(\d{2})\/(\d{2})\/(\d{2}|\d{4})\b/u.exec(text);
  const registrationYear = date?.[3];
  const registrationDate = date && registrationYear
    ? `${registrationYear.length === 2 ? `20${registrationYear}` : registrationYear}-${date[2]}-${date[1]}`
    : undefined;
  return { ...(registrationNumber ? { registrationNumber } : {}), ...(registrationDate ? { registrationDate } : {}) };
}

/** Parse only the published issue index; linked notice and instrument bodies are never fetched. */
export async function parseGazetteIssue(html: string, expected: GazetteIssueKey, allowDynamic = false): Promise<GazetteEdition> {
  assertSupportedIssue(expected, allowDynamic);
  const expectedUrl = gazetteIssueUrl(expected, allowDynamic);
  let language = '';
  let title = '';
  let h1 = '';
  let description = '';
  let issued = '';
  let dateText = '';
  let noRegistrations = false;
  let strongText = '';
  const emptyStatement = expected.language === 'en' ? 'No regulatory text was registered for publication in this issue.'
    : 'Aucun texte réglementaire n’a été enregistré pour publication dans la présente édition.';
  let dateCapturePending = false;
  let collectingDate = false;
  let skippedDateNote = false;
  const dateNote = expected.language === 'en' ? '(An asterisk indicates a notice previously published.)'
    : '(L’astérisque indique un avis déjà publié.)';
  let activeTitle = '';
  let activeHref = '';
  let activeTitleHasBreak = false;
  let currentSection = '';
  let activeHeading = '';
  let activeListItem: { afterAnchor: boolean; metadataText: string } | undefined;
  const links: { href: string; title: string; section: string; listItem?: { afterAnchor: boolean; metadataText: string } }[] = [];

  const rewriter = new HTMLRewriter() as HTMLRewriter & { transform(input: string): string };
  rewriter
    .on('html', { element(node) { language = node.getAttribute('lang') ?? ''; } })
    .on('head title', { text(chunk) { title += chunk.text; } })
    .on('meta[name="dcterms.issued"]', { element(node) { issued = node.getAttribute('content') ?? ''; } })
    .on('meta[name="dcterms.description"]', { element(node) { description = node.getAttribute('content') ?? ''; } })
    .on('h1', {
      element(node) { node.onEndTag(() => { dateCapturePending = true; }); },
      text(chunk) { h1 += chunk.text; },
    })
    .on('p', {
      element(node) {
        if (!dateCapturePending) return;
        dateCapturePending = false;
        collectingDate = true;
        node.onEndTag(() => {
          collectingDate = false;
          if (expected.part === 'I' && !skippedDateNote && normalizedText(dateText) === dateNote) {
            skippedDateNote = true;
            dateCapturePending = true;
            dateText = '';
          }
        });
      },
      text(chunk) { if (collectingDate) dateText += chunk.text; },
    })
    .on('main p strong', {
      element(node) {
        strongText = '';
        node.onEndTag(() => { if (normalizedText(strongText) === emptyStatement) noRegistrations = true; });
      },
      text(chunk) { strongText += chunk.text; },
    })
    .on('h2', {
      element(node) {
        activeHeading = '';
        node.onEndTag(() => { currentSection = normalizedText(activeHeading); });
      },
      text(chunk) { activeHeading += chunk.text; },
    })
    .on('li', {
      element(node) {
        const previous = activeListItem;
        const item = { afterAnchor: false, metadataText: '' };
        activeListItem = item;
        node.onEndTag(() => { activeListItem = previous; });
      },
      text(chunk) { if (activeListItem?.afterAnchor) activeListItem.metadataText += ` ${chunk.text} `; },
    })
    .on('a[href]', {
      element(node) {
        activeTitle = '';
        activeTitleHasBreak = false;
        activeHref = node.getAttribute('href') ?? '';
        const citation = citationPath(activeHref, expected, expectedUrl);
        if (citation) node.onEndTag(() => {
          const recordTitle = normalizedText(activeTitle);
          if (recordTitle) {
            links.push({ href: citation.href, title: recordTitle, section: currentSection, listItem: activeListItem });
            if (expected.part === 'II' && activeListItem) activeListItem.afterAnchor = true;
          }
        });
      },
      text(chunk) { if (activeHref && !activeTitleHasBreak) activeTitle += chunk.text; },
    });
  rewriter.on('a[href] br', { element() { if (activeHref) activeTitleHasBreak = true; } });
  rewriter.transform(html);

  validateGazetteIndex({ language, title, heading: h1, description, issued, dateText }, expected);

  const seen = new Set<string>();
  const records: GazetteRecord[] = [];
  for (const link of links) {
    const url = new URL(link.href);
    const token = sourceToken(url);
    const id = gazetteRecordId(expected, token);
    if (seen.has(id)) continue;
    seen.add(id);
    const isProposal = expected.part === 'I' && /^(?:proposed regulations|règlements projetés)$/iu.test(link.section);
    const kind = expected.part === 'II' ? 'instrument' : isProposal ? 'proposal' : 'notice';
    records.push({
      ...expected,
      id,
      kind,
      title: link.title,
      citationUrl: url.href,
      ...(expected.part === 'II' ? partTwoMetadata(link.listItem?.metadataText ?? '') : {}),
    });
  }
  if (!records.length && !(expected.part === 'II' && noRegistrations && !links.length)) {
    throw new Error(`Gazette issue index contained no recognized records (${links.length} candidate links).`);
  }
  return { ...expected, records };
}

/** Fetch and parse a single configured official issue index, with an optional fetch mock for replay. */
export async function fetchGazetteIssue(expected: GazetteIssueKey, send: typeof fetch = fetch, allowDynamic = false): Promise<GazetteEdition> {
  const url = gazetteIssueUrl(expected, allowDynamic);
  const response = await send(url, {
    headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15_000),
  });
  const body = await readGazetteIssueHtml(response);
  const recovered = isRecoveredIssueKey(expected) ? await repairMislinkedArticles(body, expected, url, send) : undefined;
  const repaired: { html: string; documentNotice?: GazetteRecord } =
    recovered ?? await repairIssueLinks(await repairPublishedRegistrationDate(body, expected, send), expected, send);
  const edition = await parseGazetteIssue(repaired.html, expected, allowDynamic);
  if (repaired.documentNotice) edition.records.push(repaired.documentNotice);
  if (recovered) await verifyRecoveredPartner(expected, edition, send, allowDynamic);
  return edition;
}

type GazetteIssueLinkRepair = Pick<GazetteIssueKey, 'part' | 'volume' | 'issueNumber'> & {
  language?: GazetteIssueKey['language'];
  file: string;
  observed: RegExp;
  replacement?: string;
  original: RegExp;
  alreadyPublished?: RegExp;
  documentTitle?: string;
};

const issueLinkRepairs: Readonly<Record<string, GazetteIssueLinkRepair>> = {
  '2019-03-16': { part: 'I', volume: 153, issueNumber: 11, file: 'notice-avis-eng.html',
    observed: /(<a\s+href=["'](?:\.\/)?notice-avis-eng\.html#na1)#na1(["']>\s*Significant New Activity Notice No\.(?:\s|&nbsp;)+19788\s*<\/a>)/iu,
    replacement: '$1$2',
    original: /<h2\b[^>]*\bid=["']na1["'][^>]*>\s*DEPARTMENT OF THE ENVIRONMENT\s*<\/h2>\s*<h3>[^<]+<\/h3>\s*<h4><cite>Significant New Activity Notice No\.(?:\s|&nbsp;)+19788<\/cite><\/h4>/iu },
  '2022-03-05': { part: 'I', volume: 156, issueNumber: 10, file: 'parliament-parlement-eng.html',
    observed: /<a\s+href=["'](?:\.\/)?parliament-parlement-eng\.html["']>\s*\*\s*Filing applications for private bills \(First Session, 44th Parliament\)\s*<\/a>/iu,
    original: /<h2>\s*HOUSE OF COMMONS\s*<\/h2>\s*<p>\s*First Session, 44th Parliament\s*<\/p>\s*<h3>\s*PRIVATE BILLS\s*<\/h3>/iu,
    documentTitle: 'Filing applications for private bills (First Session, 44th Parliament)' },
  '2022-03-26': { part: 'I', language: 'fr', volume: 156, issueNumber: 13, file: 'gh-rg-fra.html',
    observed: /(<a\s+href=["'](?:\.\/)?gh-rg-fra\.html)(["']>\s*Fin de l[’']appartenance à l[’']Ordre du mérite militaire\s*<\/a>)/iu,
    replacement: '$1#he1$2',
    original: /<h2\b[^>]*\bid=["']he1["'][^>]*>\s*FIN DE L[’']APPARTENANCE À L[’']ORDRE DU MÉRITE MILITAIRE\s*<\/h2>/iu },
  '2022-05-14': { part: 'I', volume: 156, issueNumber: 20, file: 'order-decret-eng.html',
    observed: /(<a\s+href=["'](?:\.\/)?order-decret-eng\.html)(["']>\s*Order Approving the Interim Order Modifying the Operation of the Heavy-duty Vehicle and Engine Greenhouse Gas Emission Regulations \(Trailer Standards\)\s*<\/a>)/iu,
    replacement: '$1#dt1$2',
    original: /<h2\b[^>]*\bid=["']dt1["'][^>]*>\s*DEPARTMENT OF THE ENVIRONMENT\s*<\/h2>\s*<h3>[^<]+<\/h3>\s*<h4><cite>Order Approving the Interim Order Modifying the Operation of the Heavy-duty Vehicle and Engine Greenhouse Gas Emission Regulations \(Trailer Standards\)<\/cite><\/h4>/iu },
  '2022-10-29': { part: 'I', volume: 156, issueNumber: 44, file: 'commis-eng.html',
    observed: /(<a\s+href=["'](?:\.\/)?commis-eng\.html)cs10(["']>\s*Part(?:\s|&nbsp;)+1 applications\s*<\/a>)/iu,
    replacement: '$1#cs10$2',
    original: /<h2\b[^>]*\bid=["']cs10["'][^>]*>\s*CANADIAN RADIO-TELEVISION AND TELECOMMUNICATIONS COMMISSION\s*<\/h2>\s*<h3>\s*PART(?:\s|&nbsp;)+1 APPLICATIONS\s*<\/h3>/iu },
  '2023-07-22': { part: 'I', volume: 157, issueNumber: 29, file: 'notice-avis-eng.html',
    observed: /(<a\s+href=["'](?:\.\/)?notice-avis-eng\.html#)ne5(["']>\s*Directive\s*<\/a>)/iu,
    replacement: '$1ne6$2',
    original: /<h2\b[^>]*\bid=["']ne6["'][^>]*>\s*OFFICE OF THE DIRECTOR OF PUBLIC PROSECUTIONS\s*<\/h2>\s*<h3>\s*DIRECTOR OF PUBLIC PROSECUTIONS ACT\s*<\/h3>\s*<h4>\s*<cite>\s*Directive\s*<\/cite>\s*<\/h4>/iu },
  '2023-12-06': { part: 'II', volume: 157, issueNumber: 25, file: 'si-tr76-eng.html',
    observed: /(<\/li>\s*)(<a\s+href=["'](?:\.\/)?si-tr76-)(?:fra|eng)(\.html["']>[^]*?<\/a>\s*<br\s*\/?\s*>\s*SI\/2023-76\s*<br\s*\/?\s*>\s*06\/12\/23\s*<br\s*\/?\s*>\s*new)(?=\s*<li>)/iu,
    replacement: '$1<li>$2eng$3</li>',
    original: /<p>\s*Registration\s*<br\s*\/?\s*>\s*SI\/2023-76(?:\s|&nbsp;)+December(?:\s|&nbsp;)+6,(?:\s|&nbsp;)+2023\s*<\/p>/iu },
  '2024-04-06': { part: 'I', volume: 158, issueNumber: 14, file: 'commis-eng.html',
    observed: /(<li>\s*<a\s+href=["'](?:\.\/)?commis-eng\.html#cst2["']>\s*Administrative decisions\s*<\/a>\s*<\/li>)/iu,
    replacement: '<li><a href="./commis-eng.html#cs3">Notice to interested parties</a></li>$1',
    alreadyPublished: /\bhref=["'][^"']*commis-eng\.html#cs3["']/iu,
    original: /<h2\b[^>]*\bid=["']cs3["'][^>]*>\s*CANADIAN RADIO-TELEVISION AND TELECOMMUNICATIONS COMMISSION\s*<\/h2>\s*<h3>\s*NOTICE TO INTERESTED PARTIES\s*<\/h3>/iu },
};

function issueLinkRepair(key: GazetteIssueKey) {
  const repair = issueLinkRepairs[key.issueDate];
  return repair && key.language === (repair.language ?? 'en') && key.part === repair.part && key.volume === repair.volume &&
    key.issueNumber === repair.issueNumber ? repair : undefined;
}

export function gazetteIssueLinkWitness(key: GazetteIssueKey): string | undefined {
  const repair = issueLinkRepair(key);
  return repair && new URL(repair.file, gazetteIssueUrl(key, true)).href;
}

async function repairIssueLinks(html: string, key: GazetteIssueKey, send: typeof fetch): Promise<{ html: string; documentNotice?: GazetteRecord }> {
  const repair = issueLinkRepair(key);
  if (!repair || !repair.observed.test(html) || repair.alreadyPublished?.test(html)) return { html };
  const url = new URL(repair.file, gazetteIssueUrl(key, true));
  const document = await readGazetteIssueHtml(await send(url, {
    headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15_000),
  }));
  let language = '';
  let issued = '';
  const parser = new HTMLRewriter() as HTMLRewriter & { transform(input: string): string };
  parser.on('html', { element(node) { language = node.getAttribute('lang') ?? ''; } });
  parser.on('meta[name="dcterms.issued"]', { element(node) { issued = node.getAttribute('content') ?? ''; } });
  parser.transform(document);
  const issueHeading = key.language === 'en'
    ? `Canada Gazette, Part ${key.part}, Volume ${key.volume}, Number ${key.issueNumber}`
    : `La Gazette du Canada, Partie ${key.part}, volume ${key.volume}, numéro ${key.issueNumber}`;
  if (language.toLowerCase().split('-')[0] !== key.language || issued !== key.issueDate ||
      !document.includes(issueHeading) || !repair.original.test(document)) {
    throw new Error(`Official Gazette article did not verify the repaired issue link: ${url.href}.`);
  }
  if (repair.documentTitle) {
    return { html, documentNotice: { ...key, id: gazetteRecordId(key, sourceToken(url)), kind: 'notice',
      title: repair.documentTitle, citationUrl: url.href } };
  }
  return { html: html.replace(repair.observed, repair.replacement ?? '') };
}

function registrationDateRepair(key: GazetteIssueKey) {
  if (key.part === 'II' && key.language === 'en' && key.issueDate === '2023-12-20' && key.volume === 157 && key.issueNumber === 26) {
    return { file: 'sor-dors275-eng.html', observed: /(\bSOR\/2023-275\s*<br\s*\/?\s*>\s*)15\/20\/23(?=\s*<\/li>)/iu,
      corrected: '15/12/23', label: 'English SOR/2023-275', registration: /^Registration\s+SOR\/2023-275\s+December 15, 2023$/iu };
  }
  if (key.part === 'II' && key.language === 'fr' && key.issueDate === '2017-06-14' && key.volume === 151 && key.issueNumber === 12) {
    return { file: 'sor-dors109-fra.html', observed: /(\bDORS\/2017-109\s*<br\s*\/?\s*>\s*)02\/16\/17(?=\s*<br)/iu,
      corrected: '02/06/17', label: 'French DORS/2017-109', registration: /^(?:Enregistrement\s+)?DORS\/2017-109\s+Le 2 juin 2017$/iu };
  }
}

export function gazetteRegistrationDateWitness(key: GazetteIssueKey): string | undefined {
  const repair = registrationDateRepair(key);
  return repair && new URL(repair.file, gazetteIssueUrl(key, true)).href;
}

async function repairPublishedRegistrationDate(html: string, key: GazetteIssueKey, send: typeof fetch): Promise<string> {
  const repair = registrationDateRepair(key);
  const witness = gazetteRegistrationDateWitness(key);
  if (!repair || !witness || !repair.observed.test(html)) return html;
  const document = await readGazetteIssueHtml(await send(witness, {
    headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15_000),
  }));
  let language = '';
  let issued = '';
  let paragraph = '';
  const paragraphs: string[] = [];
  const parser = new HTMLRewriter() as HTMLRewriter & { transform(input: string): string };
  parser.on('html', { element(node) { language = node.getAttribute('lang') ?? ''; } });
  parser.on('meta[name="dcterms.issued"]', { element(node) { issued = node.getAttribute('content') ?? ''; } });
  parser.on('p', {
    element(node) { paragraph = ''; node.onEndTag(() => { paragraphs.push(normalizedText(paragraph)); }); },
    text(chunk) { paragraph += chunk.text; },
  });
  parser.on('p br', { element() { paragraph += ' '; } });
  parser.transform(document);
  if (language.toLowerCase().split('-')[0] !== key.language || issued !== key.issueDate ||
      !paragraphs.some(value => repair.registration.test(value))) {
    throw new Error('The Gazette article does not confirm the ' + repair.label + ' registration date: ' + witness);
  }
  return html.replace(repair.observed, (_original, prefix: string) => prefix + repair.corrected);
}

async function readGazetteIssueHtml(response: Response): Promise<string> {
  const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!response.ok || contentType !== 'text/html' || !response.body) {
    await response.body?.cancel();
    throw new Error(`Unexpected Gazette response (HTTP ${response.status}, ${contentType || 'missing content type'}).`);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_INDEX_BYTES) throw new Error('Gazette index response exceeded its byte limit.');
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!total) throw new Error('Gazette index response was empty.');
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  // Replacement decoding preserves the surrounding index despite legacy typography bytes.
  return new TextDecoder('utf-8').decode(bytes);
}

function isRecoveredIssueKey(key: GazetteIssueKey): boolean {
  return key.part === 'II' && key.language === 'en' && key.issueDate === '2026-06-03' && key.volume === 160 && key.issueNumber === 11;
}

async function repairMislinkedArticles(html: string, expected: GazetteIssueKey, indexUrl: URL, send: typeof fetch): Promise<{ html: string }> {
  const observed = new Set<string>();
  let repaired = html;
  for (const match of html.matchAll(/\bhref\s*=\s*(["'])([^"']+)\1/giu)) {
    const href = match[2];
    if (!href) continue;
    const observedUrl = new URL(href, indexUrl);
    if (!observedUrl.pathname.endsWith('-fra.html')) continue;
    const token = sourceToken(observedUrl);
    const canonical = recoveredEnglishArticle(expected, token);
    if (!canonical || observed.has(token)) continue;
    await validateRecoveredEnglishArticle(canonical, expected, token, send);
    observed.add(token);
    repaired = repaired.replace(match[0], match[0].replace(href, canonical.pathname));
  }
  const missing = Object.keys(VERIFIED_ENGLISH_ARTICLES).filter((token) => !observed.has(token));
  if (missing.length) throw new Error(`Gazette English issue index did not expose all seven recoverable SOR links: ${missing.join(', ')}.`);
  return { html: repaired };
}

async function verifyRecoveredPartner(expected: GazetteIssueKey, edition: GazetteEdition, send: typeof fetch,
  allowDynamic: boolean): Promise<void> {
  const partner = await fetchGazetteIssue({ ...expected, language: 'fr' }, send, allowDynamic);
  const englishIds = edition.records.map((record) => record.id).sort();
  const frenchIds = partner.records.map((record) => record.id.replace(':fr:', ':en:')).sort();
  if (JSON.stringify(englishIds) !== JSON.stringify(frenchIds)) {
    throw new Error('Recovered English Gazette articles do not match the French partner issue records.');
  }
}
