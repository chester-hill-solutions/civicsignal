import { useId } from 'react';
import { useFetcher } from 'react-router';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import type { StatuteLookup, WorkspaceStatute } from './workspace-statute.server';

const copy = {
  en: {
    heading: 'Find a federal provision', act: 'Act or regulation (required)', section: 'Section (required)', language: 'Source language',
    search: 'Look up provision', searching: 'Looking up…', found: 'Provision found.', empty: 'No exact provision matched.',
    unavailable: 'Source lookup is unavailable.', quota: 'This workspace has reached its retrieval allowance.',
    uncertain: 'The lookup could not be confirmed. It may have used a retrieval unit.',
    invalid: 'Enter an act or regulation and a section.', operation: 'Operation ID', month: 'Usage month',
    charged: 'A completed lookup uses one workspace retrieval unit, even when there is no match.',
    official: 'Read the official provision', use: 'Use citation in note', inForce: 'In force', s: 's.',
  },
  fr: {
    heading: 'Trouver une disposition fédérale', act: 'Loi ou règlement (obligatoire)', section: 'Article (obligatoire)', language: 'Langue de la source',
    search: 'Rechercher la disposition', searching: 'Recherche…', found: 'Disposition trouvée.', empty: 'Aucune disposition ne correspond exactement.',
    unavailable: 'La recherche dans la source est indisponible.', quota: 'Cet espace a atteint sa limite de consultations.',
    uncertain: 'La recherche n’a pas pu être confirmée. Elle a peut-être utilisé une unité de consultation.',
    invalid: 'Indiquez une loi ou un règlement et un article.', operation: 'Identifiant de l’opération', month: 'Mois de facturation',
    charged: 'Une recherche effectuée utilise une unité de consultation, même sans résultat.',
    official: 'Lire la disposition officielle', use: 'Insérer la référence dans la note', inForce: 'En vigueur', s: 'art.',
  },
};

type Language = keyof typeof copy;
export type LookupResponse = { lookup: StatuteLookup | { state: 'invalid' } };
export type CitationFields = { citation: string; sourceUrl: string };

function citationLabel(provision: WorkspaceStatute) {
  const suffix = `, ${copy[provision.language].s} ${provision.section}`;
  return `${provision.act.slice(0, Math.max(0, 240 - suffix.length))}${suffix}`;
}

export function WorkspaceStatuteLookup({ destination, language, onCite }: {
  destination: string; language: Language; onCite: (citation: CitationFields) => void;
}) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<LookupResponse>();
  const busy = fetcher.state !== 'idle';
  const result = busy ? undefined : fetcher.data?.lookup;
  return <section className="workspace-section" aria-labelledby={`${id}-heading`}>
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
    <p role="status">{result && t[result.state]}{result?.state === 'uncertain' && <>
      {result.operationId && <> {t.operation} <code>{result.operationId}</code></>}
      {result.month && <> · {t.month} <code>{result.month}</code></>}
    </>}</p>
    {result?.state === 'found' && <article className="workspace-citation" aria-labelledby={`${id}-result`}>
      <h3 id={`${id}-result`} lang={result.provision.language}>{citationLabel(result.provision)}</h3>
      <p>{result.provision.citation && <span>{result.provision.citation} · </span>}
        {result.provision.inForce ? t.inForce : <span lang="en">{result.provision.status}</span>}</p>
      {result.provision.excerpt && <p className="policy-note-body" lang={result.provision.language}>{result.provision.excerpt}</p>}
      <p lang="en" className="muted">{result.attribution}</p>
      <div className="workspace-citation-actions">
        <a href={result.provision.sourceUrl}>{t.official}</a>
        <Button type="button" variant="outline" size="touch" onPress={() => onCite({
          citation: citationLabel(result.provision), sourceUrl: result.provision.sourceUrl,
        })}>{t.use}</Button>
      </div>
    </article>}
  </section>;
}
