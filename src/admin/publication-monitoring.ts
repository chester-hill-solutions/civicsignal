import { controlPlaneSchedules, publicationMonitoring, scheduledCollections } from '../../services/publications/collections.generated';
import inventory from '../routes/pipeline-inventory.json';

type Language = 'en' | 'fr';
type Publication = {
  id: string;
  collection: string;
  collections: readonly string[];
  name: string;
  partial: boolean;
  scope: Record<Language, string>;
};

const familyNames = new Map(inventory.pipelines.map(pipeline => [pipeline.id, pipeline.name]));
const scopeOverrides: Record<string, Record<Language, string>> = {
  'cihr-funding-opportunities': { en: 'CIHR funding opportunities', fr: 'Possibilités de financement des IRSC' },
  'health-canada-notices-of-compliance': { en: 'Health Canada notices of compliance', fr: 'Avis de conformité de Santé Canada' },
  'canadabuys-tender-notices': { en: 'CanadaBuys new and open notices', fr: 'Avis nouveaux et ouverts d’AchatsCanada' },
  'parliament-business-status': { en: 'Senate Progress of Legislation, session 45-1', fr: 'État des travaux législatifs du Sénat, session 45-1' },
  'house-business-status': { en: 'Bilingual House Status of Business PDF, session 45-1', fr: 'PDF bilingue de l’État des travaux de la Chambre, session 45-1' },
  'crtc-proceedings': { en: 'CRTC bilingual publication feeds', fr: 'Fils de publications bilingues du CRTC' },
  'health-canada-recalls': { en: 'Health Canada recalls and safety alerts catalogue', fr: 'Catalogue des rappels et avis de sécurité de Santé Canada' },
  'federal-announcements': { en: 'Finance Canada, ISED and Health Canada announcement feeds', fr: 'Fils d’annonces de Finances Canada, d’ISDE et de Santé Canada' },
  'statcan-daily': { en: 'Statistics Canada’s bilingual The Daily feeds', fr: 'Fils bilingues du Quotidien de Statistique Canada' },
  'justice-public-statutes-table': { en: 'Current bilingual Table of Public Statutes and Responsible Ministers', fr: 'Table bilingue actuelle des lois d’intérêt public et des ministres responsables' },
  'charter-statements': { en: 'Justice Canada Charter Statements, session 45-1', fr: 'Énoncés concernant la Charte de Justice Canada, session 45-1' },
};

// Keep the original curated order first so the overview’s familiar rows stay put.
const curatedOrder = ['FIN-07', 'REG-16', 'FIN-13', 'PAR-05', 'PAR-06', 'REG-10', 'REG-17', 'GOV-20', 'DAT-01', 'LAW-04', 'PAR-15'];
const curatedRank = new Map(curatedOrder.map((id, index) => [id, index]));

const families = new Map<string, { collection: string; partial: boolean; index: number }[]>();
for (const [index, entry] of publicationMonitoring.entries()) {
  const collections = families.get(entry.family) ?? [];
  collections.push({ collection: entry.collection, partial: entry.partial, index });
  families.set(entry.family, collections);
}

export const monitoredStagingPublications: readonly Publication[] = [...families.entries()]
  .sort(([left], [right]) => (curatedRank.get(left) ?? curatedOrder.length) - (curatedRank.get(right) ?? curatedOrder.length))
  .map(([id, entries]) => {
    const name = familyNames.get(id) ?? entries[0].collection;
    const override = entries.map(entry => scopeOverrides[entry.collection]).find(Boolean);
    return {
      id,
      collection: entries[0].collection,
      collections: entries.map(entry => entry.collection),
      name,
      partial: entries.some(entry => entry.partial),
      scope: override ?? { en: name, fr: name },
    };
  });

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
  // A control-plane-owned collection is no longer in the runner's batches,
  // but its calendar is still declared and Admin still expects the slot.
  const crons = new Set([...Object.keys(scheduledCollections), ...Object.keys(controlPlaneSchedules)]);
  for (const cron of crons) {
    const members = [...(scheduledCollections[cron] ?? []), ...(controlPlaneSchedules[cron] ?? [])];
    if (!members.some(name => name === collection)) continue;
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
