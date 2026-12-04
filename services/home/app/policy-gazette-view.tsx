import { useId } from 'react';
import { useFetcher } from 'react-router';
import type { GazettePage, GazetteWatch } from '../../../src/web/policy-gazette';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import type { WorkspaceRetrievalFailure } from './workspace-statute.server';

const copy = {
  en: {
    terms: 'Watch terms', enTerm: 'English term', frTerm: 'French term', saveTerms: 'Save terms', saving: 'Saving…',
    termsSaved: 'Watch terms saved.', invalid: 'Complete the English and French terms or reload this page to try again.',
    en: 'English Gazette', fr: 'French Gazette', charge: 'A successful page uses one retrieval unit, including an empty page.',
    check: 'Check Gazette', next: 'Check next page', checking: 'Checking…', pageSaved: 'Latest page saved.',
    busy: 'A check is in progress or the watch terms changed. Refresh before trying again.',
    unrecorded: 'The check returned a page, but it could not be saved.', unavailable: 'The Gazette feed is unavailable for this check.',
    quota: 'This workspace has reached its retrieval allowance.', uncertain: 'The check could not be confirmed. It may have used a retrieval unit.',
    operation: 'Operation ID', month: 'Usage month', never: 'Awaiting the first Gazette check.',
    baselineRequired: 'This feed cursor needs a new archive baseline.', resetAction: 'Start a new baseline', reset: 'Ready for a new baseline check.',
    baseline: 'Archive baseline. Older entries may appear as first observations.', partial: 'More pages are available.',
    quiet: 'No matching changes in the covered editions.', baselineEmpty: 'No matching records in the archive baseline.',
    checkedAt: 'Checked', part: 'Part', edition: 'stored edition', editions: 'stored editions', latest: 'latest published', coverage: 'Edition coverage',
    added: 'Added', firstObserved: 'First observed', corrected: 'Corrected', removed: 'Removed', published: 'Published',
    observed: 'Observed', matched: 'Updated metadata matches', previous: 'Previously matched', both: 'Earlier and updated metadata match',
    lost: 'The revised record no longer matches.', why: 'Why it matched',
    saveReference: 'Save for brief', savedReference: 'Saved for brief', referenceSaved: 'Saved for brief.',
    stale: 'This page has changed. Use the latest Gazette result.',
  },
  fr: {
    terms: 'Termes de veille', enTerm: 'Terme en anglais', frTerm: 'Terme en français', saveTerms: 'Enregistrer les termes', saving: 'Enregistrement…',
    termsSaved: 'Termes de veille enregistrés.', invalid: 'Indiquez les termes anglais et français ou rechargez la page pour réessayer.',
    en: 'Gazette en anglais', fr: 'Gazette en français', charge: 'Une page obtenue utilise une unité de consultation, même sans résultat.',
    check: 'Vérifier la Gazette', next: 'Vérifier la page suivante', checking: 'Vérification…', pageSaved: 'Dernière page enregistrée.',
    busy: 'Une vérification est en cours ou les termes ont changé. Actualisez la page avant de réessayer.',
    unrecorded: 'Une page a été obtenue, mais elle n’a pas pu être enregistrée.', unavailable: 'Le fil de la Gazette est indisponible pour cette vérification.',
    quota: 'Cet espace a atteint sa limite de consultations.', uncertain: 'La vérification n’a pas pu être confirmée. Elle a peut-être utilisé une unité de consultation.',
    operation: 'Identifiant de l’opération', month: 'Mois de facturation', never: 'En attente de la première vérification de la Gazette.',
    baselineRequired: 'Le curseur du fil nécessite un nouveau relevé de référence.', resetAction: 'Repartir des archives', reset: 'Le nouveau relevé peut être vérifié.',
    baseline: 'Relevé des archives. Des entrées anciennes peuvent être observées pour la première fois.', partial: 'D’autres pages sont disponibles.',
    quiet: 'Aucun changement correspondant dans les éditions couvertes.', baselineEmpty: 'Aucun résultat correspondant dans le relevé des archives.',
    checkedAt: 'Vérifié', part: 'Partie', edition: 'édition conservée', editions: 'éditions conservées', latest: 'dernière publication', coverage: 'Éditions couvertes',
    added: 'Ajout', firstObserved: 'Première observation', corrected: 'Correction', removed: 'Retrait', published: 'Publié',
    observed: 'Observé', matched: 'Les métadonnées mises à jour correspondent à', previous: 'Correspondait à', both: 'Les deux versions des métadonnées correspondent à',
    lost: 'La version révisée ne correspond plus au terme.', why: 'Raison de la correspondance',
    saveReference: 'Enregistrer pour la note', savedReference: 'Enregistré pour la note', referenceSaved: 'Source enregistrée pour la note.',
    stale: 'Cette page a changé. Utilisez le dernier résultat de la Gazette.',
  },
};

type Language = keyof typeof copy;
export type GazetteResponse = WorkspaceRetrievalFailure | { state: 'termsSaved' | 'pageSaved' | 'referenceSaved' | 'baselineRequired'
  | 'reset' | 'stale' | 'invalid' | 'unrecorded' | 'busy' };

export function GazetteTerms({ language, watches, destination }: { language: Language; watches: GazetteWatch[]; destination: string }) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<GazetteResponse>();
  const busy = fetcher.state !== 'idle';
  return <section className="workspace-section" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t.terms}</h2>
    <fetcher.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-title`}
      onSubmit={event => { if (busy) event.preventDefault(); }}>
      <input type="hidden" name="intent" value="terms" />
      <div className="workspace-note-fields" key={JSON.stringify(watches.map(watch => watch.version))}>
        <label htmlFor={`${id}-en`}>{t.enTerm}</label>
        <Input id={`${id}-en`} name="termEn" lang="en" defaultValue={watches.find(watch => watch.language === 'en')?.term}
          required maxLength={300} size="touch" />
        <label htmlFor={`${id}-fr`}>{t.frTerm}</label>
        <Input id={`${id}-fr`} name="termFr" lang="fr" defaultValue={watches.find(watch => watch.language === 'fr')?.term}
          required maxLength={300} size="touch" />
      </div>
      <Button type="submit" size="touch" aria-disabled={busy || undefined}>{busy ? t.saving : t.saveTerms}</Button>
    </fetcher.Form>
    <p role="status">{!busy && fetcher.data && t[fetcher.data.state]}</p>
  </section>;
}

function LaneInputs({ watch, intent }: { watch: GazetteWatch; intent: string }) {
  return <>
    <input type="hidden" name="intent" value={intent} />
    <input type="hidden" name="language" value={watch.language} />
    <input type="hidden" name="version" value={watch.version} />
  </>;
}

function CheckLane({ language, watch, destination }: { language: Language; watch: GazetteWatch; destination: string }) {
  const t = copy[language];
  const fetcher = useFetcher<GazetteResponse>();
  const busy = fetcher.state !== 'idle';
  const result = busy ? undefined : fetcher.data;
  return <div className="gazette-check">
    <p className="muted">{t.charge}</p>
    <fetcher.Form method="post" action={destination} onSubmit={event => { if (busy) event.preventDefault(); }}>
      <LaneInputs watch={watch} intent="check" />
      <Button type="submit" size="touch" aria-disabled={busy || undefined}>{busy ? t.checking : watch.page?.hasMore ? t.next : t.check}</Button>
    </fetcher.Form>
    <p role="status">{result && t[result.state]}{result?.state === 'uncertain' && <>
      {result.operationId && <> {t.operation} <code>{result.operationId}</code></>}
      {result.month && <> · {t.month} <code>{result.month}</code></>}
    </>}</p>
    {result?.state === 'baselineRequired' && <fetcher.Form method="post" action={destination}>
      <LaneInputs watch={watch} intent="reset" /><Button type="submit" variant="outline" size="touch">{t.resetAction}</Button>
    </fetcher.Form>}
  </div>;
}

function SaveReference({ destination, watch, eventKey, language, saved }: {
  destination: string; watch: GazetteWatch; eventKey: string; language: Language; saved: boolean;
}) {
  const t = copy[language];
  const fetcher = useFetcher<GazetteResponse>();
  const busy = fetcher.state !== 'idle';
  return <fetcher.Form method="post" action={destination} onSubmit={event => { if (saved || busy) event.preventDefault(); }}>
    <LaneInputs watch={watch} intent="save-reference" />
    <input type="hidden" name="pageId" value={watch.pageId ?? ''} />
    <input type="hidden" name="eventKey" value={eventKey} />
    <Button type="submit" variant="outline" size="touch" aria-disabled={saved || busy || undefined}>
      {busy ? t.saving : saved ? t.savedReference : t.saveReference}
    </Button>
    <p role="status">{!busy && fetcher.data && t[fetcher.data.state]}</p>
  </fetcher.Form>;
}

function GazetteDate({ value, language }: { value: string; language: Language }) {
  const dateOnly = value.length === 10;
  const formatter = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', ...(dateOnly ? {} : { timeStyle: 'short' }), timeZone: 'UTC',
  });
  return <time dateTime={value}>{formatter.format(new Date(value))}{!dateOnly && ' UTC'}</time>;
}

function GazetteResults({ watch, page, language, canSave, savedKeys, destination }: {
  watch: GazetteWatch; page: GazettePage; language: Language; canSave: boolean; savedKeys: string[]; destination: string;
}) {
  const t = copy[language];
  return <div className="gazette-results">
    <p>{t.checkedAt} <GazetteDate value={page.checkedAt} language={language} /></p>
    {page.baseline && <p>{t.baseline}</p>}
    {page.hasMore && <p>{t.partial}</p>}
    <dl className="gazette-coverage" aria-label={t.coverage}>{page.editions.map(edition => <div key={edition.part}>
      <dt>{t.part} {edition.part}</dt><dd>{edition.editionCount} {edition.editionCount === 1 ? t.edition : t.editions} · {t.latest} <GazetteDate value={edition.latest} language={language} /></dd>
    </div>)}</dl>
    {page.events.length ? <ul className="watch-events">{page.events.map(event => <li key={event.eventKey}>
      <p><strong>{page.baseline && event.kind === 'added' ? t.firstObserved : t[event.kind]}</strong> · {t.part} {event.part}</p>
      <p lang={page.language}><a href={event.citationUrl}>{event.label}</a></p>
      <p>{t.published} <GazetteDate value={event.publicationDate} language={language} /> · {t.observed} <GazetteDate value={event.observedAt} language={language} /></p>
      <p>{t.why} · {event.matches.before ? event.matches.after ? t.both : t.previous : t.matched} <q lang={watch.language}>{watch.term}</q>.
        {event.kind === 'corrected' && event.matches.before && !event.matches.after && ` ${t.lost}`}</p>
      {canSave && <SaveReference destination={destination} watch={watch} eventKey={event.eventKey} language={language} saved={savedKeys.includes(event.eventKey)} />}
    </li>)}</ul> : <p>{page.baseline ? t.baselineEmpty : t.quiet}</p>}
    <p className="muted" lang="en">{page.attribution}</p>
  </div>;
}

export function GazetteLanes({ watches, savedKeys, language, destination, canCheck, canSave }: {
  watches: GazetteWatch[]; savedKeys: string[]; language: Language; destination: string; canCheck: boolean; canSave: boolean;
}) {
  const t = copy[language];
  return watches.map(watch => <article className="watch-card" key={watch.version}>
    <div><h3>{t[watch.language]}</h3><p lang={watch.language}><q>{watch.term}</q></p></div>
    {canCheck && <CheckLane language={language} watch={watch} destination={destination} />}
    {watch.page ? <GazetteResults watch={watch} page={watch.page} language={language} canSave={canSave}
      savedKeys={savedKeys} destination={destination} /> : <p className="muted">{t.never}</p>}
  </article>);
}
