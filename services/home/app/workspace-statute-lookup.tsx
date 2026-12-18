import { useId } from 'react';
import { useFetcher } from 'react-router';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { citationLabel } from './workspace-statute-citation';
import type { StatuteLookup } from './workspace-statute.server';

export { citationLabel } from './workspace-statute-citation';

const copy = {
  en: {
    heading: 'Find a federal provision', act: 'Act or regulation (required)', section: 'Section (required)', language: 'Source language',
    search: 'Look up provision', searching: 'Looking up…', found: 'Provision found.', empty: 'No exact provision matched.',
    unavailable: 'Source lookup is unavailable.', quota: 'This workspace has reached its retrieval allowance.',
    uncertain: 'The lookup could not be confirmed. It may have used a retrieval unit.',
    invalid: 'Enter an act or regulation and a section.', operation: 'Operation ID', month: 'Usage month',
    charged: 'A completed lookup uses one workspace retrieval unit, even when there is no match.',
    official: 'Read the official provision', use: 'Use citation in note', inForce: 'In force',
    save: 'Save to policy file', saving: 'Saving…', saved: 'Saved', savedToFile: 'Saved to this file.',
    saveInvalid: 'This result can no longer be saved. Look up the provision again to get a new result.',
    saveForbidden: 'Your role can read the evidence in this file.', saveUnavailable: 'Couldn’t save the source. Try again.',
    noProof: 'Saving is unavailable for this result.', excerptChoice: 'Excerpt storage',
    excerptChoiceHint: 'Choose whether to keep the bounded excerpt shown above. The source citation and attribution are kept either way.',
    includeExcerpt: 'Include this excerpt', omitExcerpt: 'Save citation only; omit the excerpt',
  },
  fr: {
    heading: 'Trouver une disposition fédérale', act: 'Loi ou règlement (obligatoire)', section: 'Article (obligatoire)', language: 'Langue de la source',
    search: 'Rechercher la disposition', searching: 'Recherche…', found: 'Disposition trouvée.', empty: 'Aucune disposition ne correspond exactement.',
    unavailable: 'La recherche dans la source est indisponible.', quota: 'Cet espace a atteint sa limite de consultations.',
    uncertain: 'La recherche n’a pas pu être confirmée. Elle a peut-être utilisé une unité de consultation.',
    invalid: 'Indiquez une loi ou un règlement et un article.', operation: 'Identifiant de l’opération', month: 'Mois de facturation',
    charged: 'Une recherche effectuée utilise une unité de consultation, même sans résultat.',
    official: 'Lire la disposition officielle', use: 'Insérer la référence dans la note', inForce: 'En vigueur',
    save: 'Enregistrer dans le dossier', saving: 'Enregistrement…', saved: 'Enregistré', savedToFile: 'Source enregistrée dans ce dossier.',
    saveInvalid: 'Ce résultat ne peut plus être enregistré. Recherchez de nouveau la disposition.',
    saveForbidden: 'Votre rôle permet de consulter les sources du dossier.', saveUnavailable: 'Impossible d’enregistrer la source. Réessayez.',
    noProof: 'Ce résultat ne peut pas être enregistré pour le moment.', excerptChoice: 'Enregistrement de l’extrait',
    excerptChoiceHint: 'Choisissez si vous souhaitez conserver l’extrait limité affiché ci-dessus. La référence et l’attribution sont conservées dans les deux cas.',
    includeExcerpt: 'Inclure cet extrait', omitExcerpt: 'Enregistrer la référence seulement; omettre l’extrait',
  },
};

export { copy as workspaceStatuteCopy };

type Language = keyof typeof copy;
export type LookupResponse = { lookup: StatuteLookup | { state: 'invalid' }; evidenceProof?: string | null };
export type EvidenceSaveResponse = { state: 'saved' | 'already-saved' | 'saveInvalid' | 'saveForbidden' | 'saveUnavailable' };
export type CitationFields = { citation: string; sourceUrl: string };

function SaveEvidence({ destination, proof, saved, excerptAvailable, language }: {
  destination: string; proof: string; saved: boolean; excerptAvailable: boolean; language: Language;
}) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<EvidenceSaveResponse>();
  const busy = fetcher.state !== 'idle';
  const state = busy ? undefined : fetcher.data?.state;
  const status = state === 'saved' || state === 'already-saved' ? t.savedToFile : state && t[state];
  return <fetcher.Form method="post" action={destination} onSubmit={event => { if (saved || busy) event.preventDefault(); }}>
    <input type="hidden" name="intent" value="save-evidence" />
    <input type="hidden" name="proof" value={proof} />
    {excerptAvailable && <fieldset>
      <legend>{t.excerptChoice}</legend>
      <p id={`${id}-excerpt-hint`} className="muted">{t.excerptChoiceHint}</p>
      <label htmlFor={`${id}-include-excerpt`}>
        <input id={`${id}-include-excerpt`} type="radio" name="excerptChoice" value="include" defaultChecked
          aria-describedby={`${id}-excerpt-hint`} /> {t.includeExcerpt}
      </label>
      <label htmlFor={`${id}-omit-excerpt`}>
        <input id={`${id}-omit-excerpt`} type="radio" name="excerptChoice" value="omit"
          aria-describedby={`${id}-excerpt-hint`} /> {t.omitExcerpt}
      </label>
    </fieldset>}
    <Button type="submit" size="touch" aria-disabled={saved || busy || undefined} variant={saved ? 'outline' : 'default'}>
      {busy ? t.saving : saved ? t.saved : t.save}
    </Button>
    {status && <p className="workspace-save-feedback" role="status">{status}</p>}
  </fetcher.Form>;
}

export function WorkspaceStatuteLookup({ destination, language, onCite, isSaved }: {
  destination: string; language: Language; onCite: (citation: CitationFields) => void;
  isSaved: (sourceId: string, language: Language) => boolean;
}) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<LookupResponse>();
  const busy = fetcher.state !== 'idle';
  const result = busy ? undefined : fetcher.data?.lookup;
  const proof = fetcher.data?.evidenceProof;
  return <section id="find-provision" className="workspace-section policy-source-finder" aria-labelledby={`${id}-heading`} tabIndex={-1}>
    <h2 id={`${id}-heading`}>{t.heading}</h2>
    <search>
      <fetcher.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-heading`}>
        <input type="hidden" name="intent" value="lookup" />
        <label htmlFor={`${id}-act`}>{t.act}</label>
        <Input id={`${id}-act`} name="act" required maxLength={200} size="touch" />
        <label htmlFor={`${id}-section`}>{t.section}</label>
        <Input id={`${id}-section`} name="section" required maxLength={60} size="touch" />
        <label htmlFor={`${id}-language`}>{t.language}</label>
        <NativeSelect id={`${id}-language`} name="language" defaultValue={language} size="touch">
          <option value="en" lang="en">English</option><option value="fr" lang="fr">Français</option>
        </NativeSelect>
        <p className="muted">{t.charged}</p>
        <Button type="submit" size="touch" pending={busy} pendingLabel={t.searching}>{t.search}</Button>
      </fetcher.Form>
    </search>
    {result && <p role="status">{t[result.state]}{result.state === 'uncertain' && <>
      {result.operationId && <> {t.operation} <code>{result.operationId}</code></>}
      {result.month && <> · {t.month} <code>{result.month}</code></>}
    </>}</p>}
    {result?.state === 'found' && <article className="workspace-citation" aria-labelledby={`${id}-result`}>
      <h3 id={`${id}-result`} lang={result.provision.language}>{citationLabel(result.provision)}</h3>
      <p>{result.provision.citation && <span>{result.provision.citation} · </span>}
        {result.provision.inForce ? t.inForce : <span lang="en">{result.provision.status}</span>}</p>
      {result.provision.excerpt && <p className="policy-note-body" lang={result.provision.language}>{result.provision.excerpt}</p>}
      <p lang="en" className="muted">{result.attribution}</p>
      <div className="workspace-citation-actions">
        {proof ? <SaveEvidence key={proof} destination={destination} proof={proof}
          excerptAvailable={Boolean(result.provision.excerpt)} language={language}
          saved={isSaved(result.provision.id, result.provision.language)} /> : <p>{t.noProof}</p>}
        <Button type="button" variant="outline" size="touch" onPress={() => onCite({
          citation: citationLabel(result.provision), sourceUrl: result.provision.sourceUrl,
        })}>{t.use}</Button>
        <a href={result.provision.sourceUrl} target="_blank" rel="noopener noreferrer">{t.official}</a>
      </div>
    </article>}
  </section>;
}
