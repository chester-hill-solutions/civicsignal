import { scheduledCollections } from '../../services/publications/collections.generated';

type Language = 'en' | 'fr';
type Publication = {
  id: string;
  collection: typeof scheduledCollections[string][number];
  name: string;
  partial: boolean;
  scope: Record<Language, string>;
};

export const monitoredStagingPublications = [
  { id: 'FIN-07', collection: 'cihr-funding-opportunities', name: 'CIHR funding opportunities', partial: false,
    scope: { en: 'CIHR funding opportunities', fr: 'Possibilités de financement des IRSC' } },
  { id: 'REG-16', collection: 'health-canada-notices-of-compliance', name: 'Health Canada notices of compliance', partial: true,
    scope: { en: 'Health Canada notices of compliance', fr: 'Avis de conformité de Santé Canada' } },
  { id: 'FIN-13', collection: 'canadabuys-tender-notices', name: 'CanadaBuys tender notices', partial: true,
    scope: { en: 'CanadaBuys new and open notices', fr: 'Avis nouveaux et ouverts d’AchatsCanada' } },
  { id: 'PAR-05', collection: 'parliament-business-status', name: 'Senate Progress of Legislation', partial: true,
    scope: { en: 'Senate Progress of Legislation, session 45-1', fr: 'État des travaux législatifs du Sénat, session 45-1' } },
  { id: 'PAR-06', collection: 'house-business-status', name: 'House Status of Business', partial: true,
    scope: { en: 'Bilingual House Status of Business PDF, session 45-1', fr: 'PDF bilingue de l’État des travaux de la Chambre, session 45-1' } },
  { id: 'REG-10', collection: 'crtc-proceedings', name: 'CRTC publication feeds', partial: true,
    scope: { en: 'CRTC bilingual publication feeds', fr: 'Fils de publications bilingues du CRTC' } },
  { id: 'REG-17', collection: 'health-canada-recalls', name: 'Health Canada recalls and safety alerts', partial: true,
    scope: { en: 'Health Canada recalls and safety alerts catalogue', fr: 'Catalogue des rappels et avis de sécurité de Santé Canada' } },
  { id: 'GOV-20', collection: 'federal-announcements', name: 'Federal announcements', partial: true,
    scope: { en: 'Finance Canada, ISED and Health Canada announcement feeds', fr: 'Fils d’annonces de Finances Canada, d’ISDE et de Santé Canada' } },
  { id: 'DAT-01', collection: 'statcan-daily', name: 'Statistics Canada’s The Daily', partial: true,
    scope: { en: 'Statistics Canada’s bilingual The Daily feeds', fr: 'Fils bilingues du Quotidien de Statistique Canada' } },
  { id: 'LAW-04', collection: 'justice-public-statutes-table', name: 'Table of Public Statutes', partial: false,
    scope: { en: 'Current bilingual Table of Public Statutes and Responsible Ministers', fr: 'Table bilingue actuelle des lois d’intérêt public et des ministres responsables' } },
  { id: 'PAR-15', collection: 'charter-statements', name: 'Charter Statements', partial: true,
    scope: { en: 'Justice Canada Charter Statements, session 45-1', fr: 'Énoncés concernant la Charte de Justice Canada, session 45-1' } },
] as const satisfies readonly Publication[];

const occurrenceMetadataCollections = new Set(['cihr-funding-opportunities', 'health-canada-notices-of-compliance', 'canadabuys-tender-notices']);

export function hasPublicationOccurrenceMetadata(collection: string) {
  return occurrenceMetadataCollections.has(collection);
}

const calendarDays = { '*': [0, 1, 2, 3, 4, 5, 6], SUN: [0], 'MON-FRI': [1, 2, 3, 4, 5] } as const;
type Calendar = keyof typeof calendarDays;
type Slot = { minute: number; hour: number; calendar: Calendar };
const scheduleWords = {
  en: { '*': 'Daily at', SUN: 'Sundays at', 'MON-FRI': 'Weekdays at', unavailable: 'Cadence unavailable' },
  fr: { '*': 'Tous les jours à', SUN: 'Le dimanche à', 'MON-FRI': 'En semaine à', unavailable: 'Fréquence indisponible' },
};
const graceMs = 60 * 60_000;
const dayMs = 24 * graceMs;

function parseSlot(cron: string): Slot | null {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|SUN|MON-FRI)$/u.exec(cron);
  if (!match) return null;
  const minute = Number(match[1]);
  const hour = Number(match[2]);
  const calendar = match[3] as Calendar;
  return minute < 60 && hour < 24 ? { minute, hour, calendar } : null;
}

function configuredSlots(collection: string) {
  const slots: Slot[] = [];
  for (const [cron, collections] of Object.entries(scheduledCollections)) {
    if (!collections.some(name => name === collection)) continue;
    const slot = parseSlot(cron);
    if (!slot) return [];
    slots.push(slot);
  }
  return slots;
}

export function expectedPublicationSlot(collection: string, now: number): number | null {
  if (!Number.isFinite(now)) return null;
  const cutoff = now - graceMs;
  const slots = configuredSlots(collection);
  if (!slots.length) return null;
  for (let days = 0; days <= 7; days++) {
    const day = new Date(cutoff - days * dayMs);
    const weekday = day.getUTCDay();
    let latest: number | null = null;
    for (const { hour, minute, calendar } of slots) {
      if (!calendarDays[calendar].some(value => value === weekday)) continue;
      const timestamp = day.setUTCHours(hour, minute, 0, 0);
      if (timestamp <= cutoff && (latest === null || timestamp > latest)) latest = timestamp;
    }
    if (latest !== null) return latest;
  }
  return null;
}

export function publicationCadence(collection: string, language: Language = 'en') {
  const words = scheduleWords[language];
  return configuredSlots(collection).map(({ hour, minute, calendar }) => {
    const separator = language === 'fr' ? ' h ' : ':';
    return `${words[calendar]} ${String(hour).padStart(2, '0')}${separator}${String(minute).padStart(2, '0')} UTC`;
  }).join(' · ') || words.unavailable;
}
