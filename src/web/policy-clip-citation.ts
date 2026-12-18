/**
 * One canonical format for ParlVu clip citations.
 *
 * The policy file's copy-citation action (S7) and the evidence insert (S8)
 * both read from this module, so a copied citation and a saved one cannot
 * drift. Times are integer milliseconds on the official stream clock.
 */
export type ClipCitationLanguage = 'en' | 'fr';

/** The design caps a stored citation at 240 characters (docs/parlvu/04 §4.3). */
export const clipCitationMaxLength = 240;

// The House's calendar date. It lives here with the rest of the citation format so
// the copy button, the stored citation and the tests share one implementation.
const torontoDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** `YYYY-MM-DD` on the parliamentary clock (America/Toronto), DST included. */
export function clipEventDate(createdAtMs: number): string {
  const parts = torontoDate.formatToParts(createdAtMs);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(value => value.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The evidence source id for a cited clip. The evidence column caps it at 240 characters. */
export const clipSourcePrefix = 'parlvu:clip:';
export const clipSourceIdMaxClipId = 240 - clipSourcePrefix.length;

export function clipSourceId(clipId: string): string {
  return `${clipSourcePrefix}${clipId}`;
}

function clock(ms: number): string {
  const total = Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return [hours, minutes, seconds].map(part => String(part).padStart(2, '0')).join(':');
}

/** `HH:MM:SS-HH:MM:SS` for an in/out pair; hours are not capped at 24. */
export function clipSection(inMs: number, outMs: number): string {
  return `${clock(inMs)}-${clock(outMs)}`;
}

export type ClipCitationInput = {
  title: string;
  eventDate: string;
  inMs: number;
  outMs: number;
  language: ClipCitationLanguage;
};

function oneLine(value: string): string {
  return value.replace(/\s+/gu, ' ').trim();
}

/** The stable citation, in the transcript's language, at most 240 characters. */
export function clipCitation({ title, eventDate, inMs, outMs, language }: ClipCitationInput): string {
  const suffix = language === 'fr' ? 'transcription non officielle' : 'unofficial transcript';
  const citation = `ParlVu - ${oneLine(title)} - ${oneLine(eventDate)} - ${clipSection(inMs, outMs)} - ${suffix}`;
  if (citation.length <= clipCitationMaxLength) return citation;
  return `${citation.slice(0, clipCitationMaxLength - 1).trimEnd()}…`;
}

/** Who produced the transcript; never presented as the official record. */
export function clipAttribution(language: ClipCitationLanguage): string {
  return language === 'fr'
    ? 'Chambre des communes - transcription non officielle'
    : 'House of Commons - unofficial transcript';
}

function clipCaveat(language: ClipCitationLanguage): string {
  return language === 'fr'
    ? 'La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.'
    : 'Transcript may contain errors. It is not the official record.';
}

export type ClipCopyInput = ClipCitationInput & { officialUrl: string };

/** The full text the copy button writes: citation, attribution, official link, caveat. */
export function clipCopyText(input: ClipCopyInput): string {
  return [clipCitation(input), clipAttribution(input.language), input.officialUrl.trim(), clipCaveat(input.language)]
    .join('\n');
}

/**
 * Bilingual copy for the clip list and its copy action. It lives beside the
 * citation format so both languages are reviewed together; the shapes are
 * identical so a missing translation is a type error and a test failure.
 */
export const clipListCopy = {
  en: {
    title: 'Clips',
    loading: 'Loading clips…',
    unavailable: 'Clips are unavailable right now.',
    empty: 'No clips yet.',
    viewer: 'You can view this file but not add clips.',
    note: 'Note',
    excerpt: 'Read excerpt',
    savedBy: 'Saved by',
    former: 'Former user',
    open: 'Open ParlVu',
    range: 'Time range',
    copy: 'Copy citation',
    copied: 'Copied',
    copyFailed: 'Couldn’t copy automatically. Select the citation text and copy it.',
    citationText: 'Citation text',
    linked: 'Linked clip',
    copyLabel: (title: string) => `Copy citation for ${title}`,
  },
  fr: {
    title: 'Extraits',
    loading: 'Chargement des extraits…',
    unavailable: 'Les extraits sont indisponibles pour le moment.',
    empty: 'Aucun extrait pour le moment.',
    viewer: 'Vous pouvez consulter ce dossier, mais pas y ajouter d’extraits.',
    note: 'Note',
    excerpt: 'Lire l’extrait',
    savedBy: 'Enregistré par',
    former: 'Ancien compte',
    open: 'Ouvrir ParlVu',
    range: 'Plage horaire',
    copy: 'Copier la référence',
    copied: 'Copié',
    copyFailed: 'La copie automatique a échoué. Sélectionnez le texte de la référence et copiez-le.',
    citationText: 'Texte de la référence',
    linked: 'Extrait ciblé',
    copyLabel: (title: string) => `Copier la référence de ${title}`,
  },
} as const;

export type ClipListLanguage = keyof typeof clipListCopy;