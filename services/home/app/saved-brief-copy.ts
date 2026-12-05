export const savedBriefCopy = {
  en: {
    list: 'Saved briefs', detail: 'Saved brief', prepare: 'Prepare brief', empty: 'No briefs have been saved to this policy file.',
    next: 'Older briefs', first: 'Newest briefs', en: 'Saved in English', fr: 'Saved in French',
    copy: 'Copy brief', copied: 'Brief copied.', manual: 'Clipboard unavailable. Select and copy the plain text below.', plainText: 'Brief text',
    counts: (sources: number, notes: number) => `${sources} ${sources === 1 ? 'source' : 'sources'} · ${notes} ${notes === 1 ? 'note' : 'notes'}`,
    authorship: (author: string) => `Saved by ${author}`,
  },
  fr: {
    list: 'Notes de breffage enregistrées', detail: 'Note de breffage enregistrée', prepare: 'Préparer une note de breffage',
    empty: 'Aucune note de breffage n’a été enregistrée dans ce dossier.', next: 'Notes plus anciennes', first: 'Notes les plus récentes',
    en: 'Enregistrée en anglais', fr: 'Enregistrée en français',
    copy: 'Copier la note de breffage', copied: 'Note de breffage copiée.', manual: 'Presse-papiers indisponible. Sélectionnez et copiez le texte ci-dessous.', plainText: 'Texte de la note de breffage',
    counts: (sources: number, notes: number) => `${sources} ${sources === 1 ? 'source' : 'sources'} · ${notes} ${notes === 1 ? 'note' : 'notes'}`,
    authorship: (author: string) => `Enregistrée par ${author}`,
  },
};

export function formatSavedBriefTime(value: number, language: keyof typeof savedBriefCopy) {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'medium', timeZone: 'America/Toronto',
  }).format(value);
}
