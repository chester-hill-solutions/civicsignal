import type { CorpusPolicy } from "@chester-hill-solutions/corpus";

/**
 * The corpus policies for this product.
 *
 * This is the single most consequential file in the repo. Every corpus is declared
 * here with the reproduction regime its source actually permits, and the boundaries
 * are enforced by `src/licensing.ts` at emission time — not by convention.
 *
 * The written analysis, with citations to the source terms, is in
 * `docs/LICENCE-REGISTER.md`. If you change a policy here, change it there too.
 */

export const STATUTES_CANADA: CorpusPolicy = {
  id: 'statutes-canada',
  title: 'Federal statutes and regulations',
  publisher: 'Government of Canada (Justice Laws Website)',
  licence: 'Open Government Licence - Canada',
  licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
  redistribution: 'open',
  attribution:
    'Source: Justice Laws Website, Government of Canada. Reproduced under the Open Government Licence - Canada.',
  conditions: [
    'This is not an official version of the law.',
    'Exercise due diligence in ensuring the accuracy of the materials reproduced.',
  ],
  excerptMaxChars: 4000,
  allowFullText: true,
  requireSourceLink: true,
};

export const STATUTES_ONTARIO: CorpusPolicy = {
  id: 'statutes-ontario',
  title: 'Ontario statutes and regulations',
  publisher: 'Government of Ontario (e-Laws)',
  licence: 'Crown copyright — reproduction permitted',
  licenceUrl: 'https://www.ontario.ca/laws',
  redistribution: 'open',
  attribution:
    'Source: e-Laws, Government of Ontario. Unofficial version of Government of Ontario legal materials.',
  conditions: [
    'This is not an official version of the law.',
    'Acknowledge Crown copyright and the source.',
  ],
  excerptMaxChars: 4000,
  allowFullText: true,
  requireSourceLink: true,
};

export const HANSARD_FEDERAL: CorpusPolicy = {
  id: 'hansard-federal',
  title: 'House of Commons debates (Hansard), 2006–present',
  publisher: 'House of Commons of Canada',
  licence: 'Crown copyright (federal) — Speaker’s permission for non-commercial reproduction',
  licenceUrl: 'https://www.ourcommons.ca/en/important-notices',
  redistribution: 'cite-only',
  attribution:
    'Source: Debates (Hansard), House of Commons of Canada. © His Majesty the King in Right of Canada. Crown copyright.',
  conditions: [
    'The Speaker’s general permission covers accurate non-commercial reproduction presented as unofficial.',
    'Excerpts are short, attributed, and linked to the official Hansard record.',
  ],
  excerptMaxChars: 400,
  allowFullText: false,
  requireSourceLink: true,
};

export const HANSARD_SENATE: CorpusPolicy = {
  id: 'hansard-senate',
  title: 'Debates of the Senate (Hansard)',
  publisher: 'Senate of Canada',
  licence: 'Senate of Canada — permission for non-commercial reproduction',
  licenceUrl: 'https://sencanada.ca/en/intellectual-property/',
  redistribution: 'cite-only',
  attribution: 'Source: Debates of the Senate (Hansard), Senate of Canada.',
  conditions: [
    'The Senate’s general permission covers accurate, unofficial reproduction and excludes financial gain.',
    'Excerpts are short, attributed, and linked to the official transcript section.',
  ],
  excerptMaxChars: 400,
  allowFullText: false,
  requireSourceLink: true,
};

export const HANSARD_PROVINCIAL: CorpusPolicy = {
  id: 'hansard-provincial',
  title: 'Provincial legislative debates',
  publisher: 'Various provincial legislatures',
  licence: 'Crown copyright (provincial) — non-commercial',
  licenceUrl: 'https://www.canada.ca/en/transparency/terms.html',
  redistribution: 'cite-only',
  attribution:
    'Source: Legislative debates of the originating legislature. Crown copyright; reproduced as cited excerpts.',
  conditions: [
    'Quoted as excerpts with a citation to the official text; the corpus is not republished.',
    'Credit the originating legislative assembly.',
  ],
  excerptMaxChars: 400,
  allowFullText: false,
  requireSourceLink: true,
};

export const CANADA_GAZETTE: CorpusPolicy = {
  id: 'canada-gazette',
  title: 'Canada Gazette, Parts I and II',
  publisher: 'Government of Canada',
  licence: 'Crown copyright and third-party material',
  licenceUrl: 'https://www.canada.ca/en/transparency/terms.html',
  redistribution: 'metadata-only',
  attribution: 'Source: Canada Gazette, Government of Canada.',
  conditions: ['Return the issue metadata and a link to the official record.'],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const NEWS_CANADA: CorpusPolicy = {
  id: 'news-canada',
  title: 'Canadian political news (RSS and watched sources)',
  publisher: 'Various Canadian publishers',
  licence: 'Per-source publisher terms',
  licenceUrl: 'https://www.policorner.wire/',
  redistribution: 'metadata-only',
  attribution: 'Source: the originating publisher, via the CivicSignal wire. Headlines link out.',
  conditions: [
    'Headline, outlet, timestamp and link only — article text is not redistributed.',
    'Each item links to the publisher.',
  ],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const GDELT: CorpusPolicy = {
  id: 'gdelt',
  title: 'GDELT Project global press monitor',
  publisher: 'The GDELT Project',
  licence: 'GDELT Project terms — attribution required',
  licenceUrl: 'https://www.gdeltproject.org/about.html',
  redistribution: 'metadata-only',
  attribution: 'Powered by the GDELT Project. Headlines and metadata only; no article text.',
  conditions: [
    'Article text is never provided by GDELT and is never reproduced here.',
  ],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const BILLS_CANADA: CorpusPolicy = {
  id: 'bills-canada',
  title: 'Federal bills and their status',
  publisher: 'Parliament of Canada',
  licence: 'Crown copyright (federal)',
  licenceUrl: 'https://www.canada.ca/en/transparency/terms.html',
  redistribution: 'metadata-only',
  attribution:
    'Source: Parliament of Canada. Bill status and identifiers are facts; bill text is not reproduced.',
  conditions: [
    'Bill status, sponsor, identifiers and dates are reported.',
    'Bill text links to the official record and is not republished.',
  ],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const ELECTION_RESULTS: CorpusPolicy = {
  id: 'election-results',
  title: 'Federal and provincial election results by riding and polling division',
  publisher: 'Elections Canada; provincial election authorities',
  licence: 'Open Government Licence - Canada',
  licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
  redistribution: 'open',
  attribution: 'Source: Elections Canada and provincial election authorities. OGL Canada.',
  conditions: [],
  excerptMaxChars: 2000,
  allowFullText: true,
  requireSourceLink: true,
};

export const FUNDING_CANADA: CorpusPolicy = {
  id: 'funding-canada',
  title: 'NSERC College and Community Innovation and ESDC funding opportunity metadata',
  publisher:
    'Natural Sciences and Engineering Research Council of Canada (NSERC); Employment and Social Development Canada (ESDC); Government of Canada',
  licence: 'Canada.ca Terms and conditions — non-commercial reproduction only',
  licenceUrl: 'https://www.canada.ca/en/transparency/terms.html',
  redistribution: 'metadata-only',
  attribution:
    'Source: NSERC and ESDC funding opportunity listings, Government of Canada. Metadata only; ' +
    'this is a copy of the version available at the official source URL, is not the official version, ' +
    'and is not endorsed by the Government of Canada. Non-commercial use only; commercial reproduction is not approved.',
  conditions: [
    'D-08 metadata-only pre-alpha/public scope signed 2026-12-18: non-commercial use only.',
    'No Open Government Licence claim is made for NSERC or ESDC funding metadata; Canada.ca Terms and conditions apply.',
    'Commercial reproduction requires prior written permission from the copyright administrator and remains separately unapproved.',
    'Emitted fields are limited to catalogue metadata, official HTTPS links, observed date, revision metadata and attribution.',
    'Excluded from public emission: sections and programme terms, search snippets or excerpts, descriptions, ' +
      'awards or recipients, attachments, forms and unobserved historical calls.',
    'Every item or page must carry publisher attribution, the Canada.ca Terms link, an official source link, ' +
      'the observed/retrieval date, and a clear statement that it is not the official version.',
  ],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const CONSULTATIONS_CANADA: CorpusPolicy = {
  id: 'consultations-canada',
  title: 'Government of Canada consultations catalogue metadata (Open Dialogue – Consultations)',
  publisher: 'Privy Council Office / Government of Canada (Open Government Portal)',
  licence: 'Open Government Licence - Canada',
  licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
  redistribution: 'metadata-only',
  attribution:
    'Contains information licensed under the Open Government Licence – Canada. ' +
    'Source: Government of Canada Open Dialogue – Consultations catalogue, Open Government Portal, ' +
    'published by the Privy Council Office. Metadata only; this is not the official version and is not ' +
    'endorsed by the Government of Canada.',
  conditions: [
    'D-08 metadata-only pre-alpha/public scope signed 2026-12-18 under the Open Government Licence – Canada.',
    'OGL commercial permission is relied on for catalogue metadata only; personal information, third-party rights, ' +
      'official symbols and non-endorsement limits still apply.',
    'Emitted fields are limited to catalogue metadata, titles, dates, status, codes, official HTTPS source links ' +
      '(or the portal dataset link with a visible gap flag), observed date, revision metadata and OGL attribution.',
    'Excluded from public emission: descriptions and excerpts, snippets, rationale, target participants/audience, ' +
      'outcome reports and report links, participation notices, submissions and linked department notice text.',
    'Every item or page must carry the OGL – Canada attribution and licence link, the portal dataset link, ' +
      'an official source link or gap-flagged portal fallback, the observed/retrieval date and a non-endorsement notice.',
  ],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const HYDAT: CorpusPolicy = {
  id: 'hydat',
  title: 'HYDAT historical hydrometric data',
  publisher: 'Environment and Climate Change Canada (Water Office)',
  licence: 'Open Government Licence - Canada',
  licenceUrl: 'https://open.canada.ca/en/open-government-licence-canada',
  redistribution: 'open',
  attribution:
    'Data Source: Environment and Climate Change Canada. Contains information licensed under the Open Government Licence - Canada.',
  conditions: [
    'Derived station metadata and a year-scoped daily series only; the raw HYDAT archive, the SQLite member and bulk exports are never emitted.',
    'Not the official record; Environment and Climate Change Canada supplies the data "as is".',
  ],
  excerptMaxChars: 0,
  allowFullText: false,
  requireSourceLink: true,
};

export const CORPUS_POLICIES: CorpusPolicy[] = [
  STATUTES_CANADA,
  STATUTES_ONTARIO,
  HANSARD_FEDERAL,
  HANSARD_SENATE,
  HANSARD_PROVINCIAL,
  CANADA_GAZETTE,
  NEWS_CANADA,
  GDELT,
  BILLS_CANADA,
  ELECTION_RESULTS,
  FUNDING_CANADA,
  CONSULTATIONS_CANADA,
  HYDAT,
];

export const POLICIES_BY_ID: Map<string, CorpusPolicy> = new Map(
  CORPUS_POLICIES.map((p) => [p.id, p]),
);

export function policyFor(corpusId: string): CorpusPolicy | undefined {
  return POLICIES_BY_ID.get(corpusId);
}
