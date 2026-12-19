import { useId, useState, type ReactNode } from 'react';
import { useFetcher } from 'react-router';
import { policyBriefSourceKey, policyRevisionBasisLabel, type PolicyEvidenceReference } from '../../../src/web/policy-source-evidence';
import { policyEvidenceSources, type PolicyEvidenceSource } from '../../../src/web/policy-source-evidence';
import { canFollowProvision } from '../../../src/web/policy-watch';
import { Button } from '../components/ui/button';
import { copy as feedCopy } from './policy-file-feed-copy';
import { PolicyFileClips, type ClipListState } from './policy-file-clips';
import type { CitationFields } from './workspace-statute-lookup';

type EvidenceItem = PolicyEvidenceReference & { watchId?: string | null; corpusId?: string | null };

export type EvidenceTypeFilter = 'all' | PolicyEvidenceSource | 'clip';
export type EvidenceLanguageFilter = 'all' | 'en' | 'fr';

export const copy = {
  en: {
    title: 'Evidence', find: 'Find a federal provision', empty: 'No evidence saved yet. Search for a federal provision or save a supported source from its feed row.',
    readEmpty: 'No evidence has been saved to this file.', en: 'English', fr: 'French',
    savedBy: 'Saved by', former: 'Former user', excerpt: 'Read saved excerpt', cite: 'Use citation in note',
    source: 'Source', type: 'Type', revision: 'Revision', details: 'Record details',
    statute: 'Federal legislation', committee: 'Committee record', hansard: 'House and Senate debate', gazette: 'Canada Gazette',
    consultation: 'Consultations', bill: feedCopy.en.bill.type,
    follow: 'Follow provision', unfollow: 'Unfollow provision', following: 'Following', adding: 'Following…', removing: 'Unfollowing…',
    followed: 'Following this provision.', unfollowed: 'Stopped following this provision.', followError: 'Couldn’t update this provision. Try again.',
    parlvu: 'ParlVu source', range: 'Time range',
    parlvuCaveat: 'Transcript may contain errors. It is not the official record.',
    filterLabel: 'Filter saved evidence', filterType: 'Source type', allTypes: 'All source types',
    filterLanguage: 'Language', allLanguages: 'All languages', clearFilters: 'Clear filters',
    clips: 'Saved clips', filteredEmpty: 'No saved sources match these filters.',
    showing: (shown: number, total: number) => `Showing ${shown} of ${total} saved sources`,
  },
  fr: {
    title: 'Preuves', find: 'Trouver une disposition fédérale', empty: 'Aucune preuve enregistrée. Recherchez une disposition fédérale ou enregistrez une source prise en charge depuis son fil.',
    readEmpty: 'Aucune preuve n’a été enregistrée dans ce dossier.', en: 'Anglais', fr: 'Français',
    savedBy: 'Enregistré par', former: 'Ancien compte', excerpt: 'Lire l’extrait enregistré', cite: 'Insérer la référence dans la note',
    source: 'Source', type: 'Type', revision: 'Révision', details: 'Détails du document',
    statute: 'Législation fédérale', committee: 'Document de comité', hansard: 'Débats de la Chambre et du Sénat', gazette: 'Gazette du Canada',
    consultation: 'Consultations', bill: feedCopy.fr.bill.type,
    follow: 'Suivre la disposition', unfollow: 'Cesser de suivre la disposition', following: 'Suivie', adding: 'Activation du suivi…', removing: 'Arrêt du suivi…',
    followed: 'Vous suivez cette disposition.', unfollowed: 'Le suivi de cette disposition a été arrêté.', followError: 'Impossible de modifier le suivi. Réessayez.',
    parlvu: 'Source ParlVu', range: 'Plage horaire',
    parlvuCaveat: 'La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.',
    filterLabel: 'Filtrer les preuves enregistrées', filterType: 'Type de source', allTypes: 'Tous les types de source',
    filterLanguage: 'Langue', allLanguages: 'Toutes les langues', clearFilters: 'Effacer les filtres',
    clips: 'Extraits enregistrés', filteredEmpty: 'Aucune source enregistrée ne correspond à ces filtres.',
    showing: (shown: number, total: number) => `Affichage de ${shown} sources enregistrées sur ${total}`,
  },
};

export function parseEvidenceTypeFilter(value: string | null | undefined): EvidenceTypeFilter {
  if (value === 'clip' || (policyEvidenceSources as readonly string[]).includes(value ?? '')) return value as EvidenceTypeFilter;
  return 'all';
}

export function parseEvidenceLanguageFilter(value: string | null | undefined): EvidenceLanguageFilter {
  return value === 'en' || value === 'fr' ? value : 'all';
}

export function evidenceMatchesFilters(
  item: Pick<PolicyEvidenceReference, 'source' | 'language'>,
  type: EvidenceTypeFilter,
  language: EvidenceLanguageFilter,
) {
  const matchesType = type === 'all' || (type !== 'clip' && item.source === type);
  return matchesType && (language === 'all' || item.language === language);
}

export function filterEvidence<T extends Pick<PolicyEvidenceReference, 'source' | 'language'>>(
  items: readonly T[], type: EvidenceTypeFilter, language: EvidenceLanguageFilter,
): T[] {
  return items.filter(item => evidenceMatchesFilters(item, type, language));
}

export function groupEvidence<T extends Pick<PolicyEvidenceReference, 'source'>>(items: readonly T[]) {
  return policyEvidenceSources
    .map(source => ({ source, items: items.filter(item => item.source === source) }))
    .filter(group => group.items.length > 0);
}

export type FollowResponse = { state: 'followed' | 'unfollowed' | 'followError' };

function FollowControl({ source, destination, language }: {
  source: Pick<PolicyEvidenceReference, 'sourceId' | 'language'> & { watchId?: string | null };
  destination: string; language: keyof typeof copy;
}) {
  const t = copy[language];
  const fetcher = useFetcher<FollowResponse>();
  const busy = fetcher.state !== 'idle';
  const intent = source.watchId ? 'unfollow' : 'follow';
  const pendingLabel = fetcher.formData?.get('intent') === 'unfollow' ? t.removing : t.adding;
  return <fetcher.Form method="post" action={destination} onSubmit={event => { if (busy) event.preventDefault(); }}>
    <input type="hidden" name="intent" value={intent} />
    {source.watchId ? <input type="hidden" name="watchId" value={source.watchId} /> : <>
      <input type="hidden" name="sourceId" value={source.sourceId} />
      <input type="hidden" name="language" value={source.language} />
    </>}
    <Button type="submit" size="touch" variant="outline" aria-disabled={busy || undefined}>
      {busy ? pendingLabel : t[intent]}
    </Button>
    {!busy && fetcher.data && <p className="workspace-save-feedback" role="status">{t[fetcher.data.state]}</p>}
  </fetcher.Form>;
}

function evidenceSourceUrl(source: EvidenceItem) {
  return source.officialUrl || source.sourceUrl;
}

function evidenceTitle(source: EvidenceItem) {
  return source.title || source.citation;
}

function evidenceSubtype(source: EvidenceItem, sourceType: string) {
  if (source.source === 'bill') return null;
  return source.kind || source.gazette?.kind || source.act || sourceType;
}

function evidenceSavedAt(source: EvidenceItem) {
  return typeof source.savedAt === 'number' && Number.isFinite(source.savedAt) ? source.savedAt : null;
}

/** Bills and metadata-only consultations never render an excerpt or description. */
function evidenceShowsExcerpt(source: EvidenceItem) {
  return source.source !== 'bill' && source.source !== 'consultation' && Boolean(source.excerpt);
}

function evidenceSurfaceState(evidenceCount: number, filteredCount: number, typeFilter: EvidenceTypeFilter,
  languageFilter: EvidenceLanguageFilter, clipsAvailable: boolean) {
  return {
    filterActive: typeFilter !== 'all' || languageFilter !== 'all',
    clipsVisible: clipsAvailable && (typeFilter === 'all' || typeFilter === 'clip'),
    showFilters: evidenceCount > 0 || clipsAvailable,
    typedEmpty: evidenceCount === 0 && !clipsAvailable,
    filteredEmpty: (evidenceCount > 0 && filteredCount === 0 && typeFilter !== 'clip')
      || (evidenceCount === 0 && clipsAvailable && !(typeFilter === 'all' || typeFilter === 'clip')),
  };
}

function EvidenceSourceDetails({ source, language, parlvu, sourceType, subtype, sourceDate }: {
  source: EvidenceItem; language: keyof typeof copy; parlvu: boolean; sourceType: string;
  subtype: string | null; sourceDate: string | null | undefined;
}) {
  const t = copy[language];
  const isBill = source.source === 'bill';
  const attributionLanguage = parlvu || source.source === 'consultation' ? source.language : 'en';
  const sourceUrl = evidenceSourceUrl(source);
  return <div>
    <h4 lang={source.language}><a href={sourceUrl} target="_blank" rel="noopener noreferrer">{evidenceTitle(source)}</a></h4>
    <p className="muted">{parlvu && <>{t.parlvu} · </>}{t.source}: {sourceType}{subtype && <> · {t.type}: {subtype}</>} · {t[source.language]}</p>
    {isBill ? <p className="muted">{feedCopy[language].bill.attribution}</p>
      : source.attribution && <p className="muted" lang={attributionLanguage}>{source.attribution}</p>}
    {parlvu && <p className="muted">{t.parlvuCaveat}</p>}
    <details className="policy-evidence-details">
      <summary>{t.details}</summary>
      <p className="muted" data-evidence-revision><span>{t.revision}:</span>{' '}<code>{source.revisionId}</code>{' '}<span data-evidence-revision-basis={source.revisionBasis}>{policyRevisionBasisLabel(source.revisionBasis, language)}</span></p>
      {sourceDate && <p className="muted"><time dateTime={sourceDate}>{sourceDate}</time></p>}
      {parlvu && source.section && <p className="muted">{t.range}: <span>{source.section}</span></p>}
    </details>
  </div>;
}

function EvidenceActions({ source, language, savedAt, date, destination, onCite }: {
  source: EvidenceItem; language: keyof typeof copy; savedAt: number | null;
  date: Intl.DateTimeFormat; destination: string; onCite?: (fields: CitationFields) => void;
}) {
  const t = copy[language];
  const sourceUrl = evidenceSourceUrl(source);
  return <div className="policy-evidence-meta">
    {(source.author || savedAt !== null) && <p className="muted">{t.savedBy} {source.author ?? t.former}
      {savedAt !== null && <> · <time dateTime={new Date(savedAt).toISOString()}>{date.format(savedAt)}</time></>}</p>}
    {onCite && <div className="policy-evidence-actions">
      {source.source === 'statute' && canFollowProvision(source) &&
        <FollowControl source={source} destination={destination} language={language} />}
      <Button type="button" variant="outline" size="touch" onPress={() => onCite({ citation: source.citation, sourceUrl })}>
        {t.cite}
      </Button>
    </div>}
    {source.source === 'statute' && !onCite && source.watchId && <span className="muted">{t.following}</span>}
  </div>;
}

function EvidenceRow({ source, language, date, destination, onCite }: {
  source: EvidenceItem; language: keyof typeof copy; date: Intl.DateTimeFormat; destination: string;
  onCite?: (fields: CitationFields) => void;
}) {
  const t = copy[language];
  const parlvu = source.corpusId === 'parlvu-hoc';
  const sourceType = t[source.source];
  const subtype = evidenceSubtype(source, sourceType);
  const savedAt = evidenceSavedAt(source);
  const sourceDate = source.sourceDate || source.gazette?.publicationDate;
  return <li key={policyBriefSourceKey(source)} data-source={source.source} data-language={source.language}>
    <EvidenceSourceDetails source={source} language={language} parlvu={parlvu} sourceType={sourceType}
      subtype={subtype} sourceDate={sourceDate} />
    {evidenceShowsExcerpt(source) && <details>
      <summary>{t.excerpt}</summary><p className="policy-note-body" lang={source.language}>{source.excerpt}</p>
    </details>}
    <EvidenceActions source={source} language={language} savedAt={savedAt} date={date}
      destination={destination} onCite={onCite} />
  </li>;
}

function EvidenceFilters({ language, typeFilter, languageFilter, showClipOption, sourceCount, filteredCount,
  filterActive, onType, onLanguage, onClear }: {
  language: keyof typeof copy; typeFilter: EvidenceTypeFilter; languageFilter: EvidenceLanguageFilter;
  showClipOption: boolean; sourceCount: number; filteredCount: number; filterActive: boolean;
  onType: (value: string) => void; onLanguage: (value: string) => void; onClear: () => void;
}) {
  const t = copy[language];
  const id = useId();
  const typeId = `${id}-type`;
  const languageId = `${id}-language`;
  const typeOptions: readonly Exclude<EvidenceTypeFilter, 'all'>[] = showClipOption
    ? [...policyEvidenceSources, 'clip'] : [...policyEvidenceSources];
  return <fieldset data-evidence-filters>
    <legend>{t.filterLabel}</legend>
    <div data-evidence-filter>
      <label htmlFor={typeId}>{t.filterType}</label>
      <select id={typeId} name="evidenceType" value={typeFilter}
        onChange={event => onType(event.currentTarget.value)}>
        <option value="all">{t.allTypes}</option>
        {typeOptions.map(option => <option key={option} value={option}>{option === 'clip' ? t.clips : t[option]}</option>)}
      </select>
    </div>
    <div data-evidence-filter>
      <label htmlFor={languageId}>{t.filterLanguage}</label>
      <select id={languageId} name="evidenceLang" value={languageFilter}
        onChange={event => onLanguage(event.currentTarget.value)}>
        <option value="all">{t.allLanguages}</option>
        <option value="en">{t.en}</option>
        <option value="fr">{t.fr}</option>
      </select>
    </div>
    {filterActive && <Button type="button" variant="outline" size="touch" onPress={onClear}>{t.clearFilters}</Button>}
    {filterActive && sourceCount > 0 && <p className="muted" data-evidence-status role="status">{t.showing(filteredCount, sourceCount)}</p>}
  </fieldset>;
}

export function PolicyFileEvidence({ language, evidence, canFind, onCite, destination, finder,
  clips, canWriteClips = false, canCiteClipsToBrief = true,
  initialTypeFilter = 'all', initialLanguageFilter = 'all', onFilterChange }: {
  language: keyof typeof copy; evidence: readonly EvidenceItem[]; canFind: boolean; destination: string;
  onCite?: (fields: CitationFields) => void; finder?: ReactNode;
  clips?: Promise<ClipListState> | null; canWriteClips?: boolean; canCiteClipsToBrief?: boolean;
  initialTypeFilter?: EvidenceTypeFilter; initialLanguageFilter?: EvidenceLanguageFilter;
  onFilterChange?: (type: EvidenceTypeFilter, language: EvidenceLanguageFilter) => void;
}) {
  const t = copy[language];
  const groupId = useId();
  const clipsAvailable = Boolean(clips);
  const [typeFilter, setTypeFilter] = useState<EvidenceTypeFilter>(
    () => (initialTypeFilter === 'clip' && !clipsAvailable ? 'all' : initialTypeFilter));
  const [languageFilter, setLanguageFilter] = useState<EvidenceLanguageFilter>(initialLanguageFilter);
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const filteredEvidence = filterEvidence(evidence, typeFilter, languageFilter);
  const groups = groupEvidence(filteredEvidence);
  const view = evidenceSurfaceState(evidence.length, filteredEvidence.length, typeFilter, languageFilter, clipsAvailable);
  const overallEmpty = canFind ? t.empty : t.readEmpty;

  function changeType(value: string) {
    const parsed = parseEvidenceTypeFilter(value);
    const next = parsed === 'clip' && !clipsAvailable ? 'all' : parsed;
    setTypeFilter(next);
    onFilterChange?.(next, languageFilter);
  }
  function changeLanguage(value: string) {
    const next = parseEvidenceLanguageFilter(value);
    setLanguageFilter(next);
    onFilterChange?.(typeFilter, next);
  }
  function clearFilters() {
    setTypeFilter('all');
    setLanguageFilter('all');
    onFilterChange?.('all', 'all');
  }

  return <section id="policy-file-evidence" className="workspace-section" aria-labelledby="policy-evidence-title">
    <h2 id="policy-evidence-title">{t.title}</h2>
    {view.showFilters && <EvidenceFilters language={language} typeFilter={typeFilter} languageFilter={languageFilter}
      showClipOption={clipsAvailable} sourceCount={evidence.length} filteredCount={filteredEvidence.length}
      filterActive={view.filterActive} onType={changeType} onLanguage={changeLanguage} onClear={clearFilters} />}
    {groups.map(group => {
      const headingId = `${groupId}-group-${group.source}`;
      return <section key={group.source} data-evidence-group={group.source} aria-labelledby={headingId}>
        <h3 id={headingId}>{t[group.source]} <span data-evidence-count>({group.items.length})</span></h3>
        <ul className="workspace-list policy-evidence">
          {group.items.map(source => <EvidenceRow key={policyBriefSourceKey(source)} source={source}
            language={language} date={date} destination={destination} onCite={onCite} />)}
        </ul>
      </section>;
    })}
    {view.filteredEmpty && <p className="policy-evidence-empty muted">{t.filteredEmpty}</p>}
    {view.typedEmpty && <p className="policy-evidence-empty muted">{overallEmpty}</p>}
    {clips && view.clipsVisible && <PolicyFileClips language={language} clips={clips}
      canWrite={canWriteClips} canCiteToBrief={canCiteClipsToBrief} destination={destination}
      embedded languageFilter={languageFilter} emptyMessage={evidence.length === 0 ? overallEmpty : undefined} />}
    {canFind && <details className="policy-evidence-finder" id="evidence-finder">
      <summary>{t.find}</summary>
      {finder}
    </details>}
  </section>;
}
