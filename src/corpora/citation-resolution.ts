import { parseCitation } from '@chester-hill-solutions/corpus';
import { normalizeForSearch } from '../text';

export const CITATION_ACT_ALIASES: Readonly<Record<string, string>> = {
  'labour code': 'Canada Labour Code',
  'human rights act': 'Canadian Human Rights Act',
  'code du travail': 'Code canadien du travail',
};

const NON_FEDERAL_QUALIFIER =
  /\b(?:(?:ontario|quebec|british\s+columbia|alberta|saskatchewan|manitoba|nova\s+scotia|new\s+brunswick|prince\s+edward\s+island|newfoundland|labrador|yukon|northwest\s+territories|nunavut|provincial|territorial|province|territory)\b|(?:b\.c\.?|ont\.|que\.|alta\.|sask\.|man\.|n\.s\.|n\.b\.|p\.e\.i\.|nfld\.|n\.l\.|y\.t\.|n\.w\.t\.|nvt\.)(?=$|[^a-z.]))/u;
const SECTION_LABEL = String.raw`\d+(?:\.\d+)?(?:\s*\(\s*[0-9a-z]+\s*\))*`;
const BARE_SECTION_LABEL = String.raw`\b(${SECTION_LABEL})\s+(?:of|in)\s+(?:the\s+)?`;

type ActReference = { type: 'exact'; title: string } | { type: 'alias'; title: string };

function sectionLabels(text: string): string[] {
  const labels = new Set<string>();
  const explicitLabel = new RegExp(SECTION_LABEL, 'gi');
  for (const marker of text.matchAll(/\b(?:sections?|s\.)\s*/gi)) {
    const afterMarker = text.slice(marker.index + marker[0].length);
    // A period between digits belongs to a decimal label, rather than ending the sentence.
    const end = afterMarker.search(/\b(?:of|in)\b|[;?!]|(?<!\d)\.|\.(?!\d)/i);
    const span = end === -1 ? afterMarker : afterMarker.slice(0, end);
    for (const [label] of span.matchAll(explicitLabel)) {
      labels.add(label.replace(/\s+/g, '').toLowerCase());
    }
  }
  if (labels.size > 0) return [...labels];

  const bareList = new RegExp(
    String.raw`\b${SECTION_LABEL}\s*(?:,\s*(?:and\b)?|\band\b|&)\s*${SECTION_LABEL}\s+(?:of|in)\b`,
    'i',
  );
  if (bareList.test(text)) return [];

  for (const [, label] of text.matchAll(new RegExp(BARE_SECTION_LABEL, 'gi'))) {
    if (label) labels.add(label.replace(/\s+/g, '').toLowerCase());
  }
  return [...labels];
}

function matchBareSection(text: string, label: string): { section: string; matched: string } | null {
  const match = new RegExp(BARE_SECTION_LABEL, 'i').exec(text);
  const section = match?.[1]?.replace(/\s+/g, '');
  if (!match || !section || section.toLowerCase() !== label) return null;
  return { section, matched: match[0] };
}

function exactActReferences(text: string, titles: readonly string[]): ActReference[] {
  const loweredText = text.toLowerCase();
  const occurrences: { title: string; start: number; end: number }[] = [];
  for (const title of titles) {
    const loweredTitle = title.toLowerCase();
    if (!loweredTitle) continue;
    for (let start = loweredText.indexOf(loweredTitle); start !== -1; start = loweredText.indexOf(loweredTitle, start + 1)) {
      occurrences.push({ title, start, end: start + loweredTitle.length });
    }
  }

  const maximal = occurrences.filter((occurrence) => !occurrences.some((other) =>
    other.end - other.start > occurrence.end - occurrence.start &&
    other.start <= occurrence.start && other.end >= occurrence.end));
  const distinct = new Map<string, string>();
  for (const occurrence of maximal) distinct.set(occurrence.title.toLowerCase(), occurrence.title);
  return [...distinct.values()].map((title) => ({ type: 'exact', title }));
}

function aliasActReferences(text: string, exactTitles: readonly string[]): ActReference[] {
  const normalizedText = normalizeForSearch(text);
  const normalizedTitles = exactTitles.map(normalizeForSearch);
  return Object.entries(CITATION_ACT_ALIASES)
    .map(([phrase, title]) => ({ phrase: normalizeForSearch(phrase), title }))
    .filter(({ phrase, title }) =>
      normalizedText.includes(phrase) &&
      !exactTitles.some((exactTitle) => exactTitle.toLowerCase() === title.toLowerCase()) &&
      !normalizedTitles.some((exactTitle) => exactTitle.includes(phrase)))
    .map(({ title }) => ({ type: 'alias', title }));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function preserveNestedSection(section: string, text: string, matched: string): string {
  const parsed = /^(\d+(?:\.\d+)?)(?:\(([0-9a-z]+)\))?$/i.exec(section);
  const matchedAt = new RegExp(`\\b${escapeRegExp(matched)}`, 'i').exec(text)?.index;
  if (!parsed || matchedAt === undefined) return section;
  const parentLabel = parsed[1];
  if (!parentLabel) return section;
  const parent = escapeRegExp(parentLabel);
  const firstMarker = parsed[2] ? String.raw`\s*\(\s*${parsed[2]}\s*\)` : '';
  const sectionLabel = new RegExp(`\\b${parent}${firstMarker}`, 'i').exec(text.slice(matchedAt));
  if (!sectionLabel) return section;
  const sectionAt = matchedAt + sectionLabel.index;
  const nestedMarkers = new RegExp(`^${parent}${firstMarker}((?:\\([0-9a-z]+\\))+)`, 'i')
    .exec(text.slice(sectionAt));
  return nestedMarkers ? section + nestedMarkers[1] : section;
}

export interface ResolvedCitationMatch {
  citation: { act: string; section: string; matched: string };
  actConfidence: 'exact' | 'alias';
}

export function normalizeProvisionSection(section: string): string {
  const trimmed = section.trim();
  return trimmed.replace(/^(\d+(?:\.\d+)?)(?:\s*\([0-9a-z]+\))+\s*$/i, '$1');
}

export function resolveCitationFromText(
  text: string,
  titles: readonly string[],
): ResolvedCitationMatch | null {
  const labels = sectionLabels(text);
  const label = labels[0];
  if (labels.length !== 1 || !label) return null;

  const exactReferences = exactActReferences(text, titles);
  const actReferences = [
    ...exactReferences,
    ...aliasActReferences(text, exactReferences.map((reference) => reference.title)),
  ];
  if (actReferences.length !== 1) return null;

  const reference = actReferences[0];
  if (!reference) return null;
  const parsed = parseCitation(text, [...titles]);
  if (reference.type === 'exact') {
    if (parsed && (parsed.actConfidence !== 'exact' || parsed.citation.act !== reference.title)) return null;
  } else if (NON_FEDERAL_QUALIFIER.test(normalizeForSearch(text)) || !titles.includes(reference.title)) {
    return null;
  }

  // The vendored parser's bare pattern does not capture the section label.
  const citation = parsed?.citation ?? matchBareSection(text, label);
  if (!citation) return null;
  return {
    citation: {
      act: reference.title,
      section: preserveNestedSection(citation.section, text, citation.matched),
      matched: citation.matched,
    },
    actConfidence: reference.type,
  };
}
