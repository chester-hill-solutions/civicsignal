export const savedBriefCopy = {
  en: {
    title: 'Briefs', list: 'Saved briefs', detail: 'Saved brief', prepare: 'Prepare brief', empty: 'No briefs have been saved to this policy file.',
    authored: 'Authored briefs', snapshots: 'Saved snapshots', newBrief: 'New brief',
    authoredEmpty: 'No authored briefs yet.',
    authoredLoading: 'Loading authored briefs…', authoredUnavailable: 'Couldn’t load authored briefs. Reload the page to try again.',
    snapshotsLoading: 'Loading saved snapshots…', snapshotsUnavailable: 'Couldn’t load saved snapshots. Reload the page to try again.',
    draft: 'Draft', final: 'Final',
    languages: { en: 'English', fr: 'French' }, version: (version: number) => `Version ${version}`,
    updated: 'Updated', authoredBy: (author: string) => `By ${author}`,
    next: 'Older briefs', first: 'Newest briefs', en: 'Saved in English', fr: 'Saved in French',
    copy: 'Copy brief', copied: 'Brief copied.', manual: 'Clipboard unavailable. Select and copy the plain text below.', plainText: 'Brief text',
    counts: (sources: number, notes: number) => `${sources} ${sources === 1 ? 'source' : 'sources'} · ${notes} ${notes === 1 ? 'note' : 'notes'}`,
    authorship: (author: string) => `Saved by ${author}`,
  },
  fr: {
    title: 'Notes de breffage', list: 'Notes de breffage enregistrées', detail: 'Note de breffage enregistrée', prepare: 'Préparer une note de breffage',
    empty: 'Aucune note de breffage n’a été enregistrée dans ce dossier.', next: 'Notes plus anciennes', first: 'Notes les plus récentes',
    authored: 'Notes rédigées', snapshots: 'Instantanés enregistrés', newBrief: 'Nouvelle note',
    authoredEmpty: 'Aucune note rédigée pour le moment.',
    authoredLoading: 'Chargement des notes rédigées…', authoredUnavailable: 'Impossible de charger les notes rédigées. Rechargez la page pour réessayer.',
    snapshotsLoading: 'Chargement des instantanés enregistrés…', snapshotsUnavailable: 'Impossible de charger les instantanés enregistrés. Rechargez la page pour réessayer.',
    draft: 'Brouillon', final: 'Finale',
    languages: { en: 'Anglais', fr: 'Français' }, version: (version: number) => `Version ${version}`,
    updated: 'Mise à jour', authoredBy: (author: string) => `Par ${author}`,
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
