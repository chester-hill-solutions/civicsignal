import { useEffect, useId, useState } from 'react';
import { useFetcher } from 'react-router';
import type { GazettePage, GazetteWatch } from '../../../src/web/policy-gazette';
import type { PolicyWatchState, PolicyWatchStateKind } from '../../../src/web/policy-watch-state';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { WatchStateBadge } from './watch-presentation';
import { watchTime } from './watch-state-copy';
import type { WorkspaceRetrievalFailure } from './workspace-statute.server';

const copy = {
  en: {
    terms: 'Watch terms', enTerm: 'English term', frTerm: 'French term', saveTerms: 'Save terms', saving: 'Saving…',
    termsSaved: 'Watch terms saved.', invalid: 'Enter at least one term or reload this page to try again.',
    termsHint: 'Enter one or both languages. The language you leave blank stays unchanged.',
    confirmReplace: 'Replacing a term clears its saved Gazette page. Confirm to replace the changed term.', confirm: 'Confirm replacement',
    cancel: 'Cancel', noTerms: 'No saved terms.',
    en: 'English Gazette', fr: 'French Gazette', charge: 'A successful page uses one retrieval unit, including an empty page.',
    check: 'Check Gazette', next: 'Check next page', checking: 'Checking…', pageSaved: 'Latest page saved.',
    busy: 'A check is in progress or the watch terms changed. Refresh before trying again.',
    unrecorded: 'The check returned a page, but it could not be saved.', unavailable: 'The Gazette feed is unavailable for this check.',
    quota: 'This workspace has reached its retrieval allowance.', uncertain: 'The check could not be confirmed. It may have used a retrieval unit.',
    operation: 'Operation ID', month: 'Usage month', never: 'Watching — no completed check yet.',
    pending: 'Watching — no completed check yet.',
    blocked: 'This term includes an exclusion. Gazette checks cannot apply exclusions, so checking is blocked until the terms change.',
    baselineRequired: 'This source-feed cursor needs a new baseline.', resetAction: 'Start a new source-feed baseline', reset: 'Ready for a new baseline check.',
    feedOnly: 'Local source-feed view only; this is not an authoritative record. Official completeness and the current official source head are not independently verified.',
    baseline: 'Baseline for this source feed only. “Added” means first observed in this feed baseline.', partial: 'More pages are available.',
    noMatches: 'No matches in the pages checked so far; this is not proof nothing changed',
    gapCount: (count: number) => `Partial source-feed page: ${count} known observation ${count === 1 ? 'gap' : 'gaps'}.`,
    quiet: 'Checked — no matches in the covered editions.', baselineEmpty: 'No matching records in the archive baseline.',
    notCheckedYet: 'Not checked yet — saved terms are not being watched.',
    partialCheck: 'Partial check — some source-feed observations may not be fully represented. Saved references are unaffected. Try again.',
    checkedAt: 'Checked', part: 'Part', edition: 'edition listed locally', editions: 'editions listed locally', latest: 'latest date listed locally', coverage: 'Editions returned by this check',
    coverageToggle: 'Editions checked',
    added: 'Source feed reported added', firstObserved: 'First observed in this source-feed baseline (Source feed reported added; not a new publication)',
    corrected: 'Source feed reported corrected', removed: 'Source feed reported removed', sourcePublicationDate: 'Source publication date', published: 'Published',
    observed: 'Feed observed', matched: 'Updated metadata matches', previous: 'Previously matched', both: 'Earlier and updated metadata match',
    lost: 'The revised record no longer matches.', why: 'Why it matched',
    saveReference: 'Save for brief', savedReference: 'Saved for brief', referenceSaved: 'Saved for brief.',
    addToBrief: 'Add to brief', addingToBrief: 'Adding…', addToBriefFailed: 'This Gazette event could not be added. Refresh and try again.',
    stale: 'This page has changed. Use the latest Gazette result.',
  },
  fr: {
    terms: 'Termes de veille', enTerm: 'Terme en anglais', frTerm: 'Terme en français', saveTerms: 'Enregistrer les termes', saving: 'Enregistrement…',
    termsSaved: 'Termes de veille enregistrés.', invalid: 'Indiquez au moins un terme ou rechargez la page pour réessayer.',
    termsHint: 'Indiquez une ou deux langues. La langue laissée vide reste inchangée.',
    confirmReplace: 'Remplacer un terme efface sa page de la Gazette enregistrée. Confirmez le remplacement du terme modifié.', confirm: 'Confirmer le remplacement',
    cancel: 'Annuler', noTerms: 'Aucun terme enregistré.',
    en: 'Gazette en anglais', fr: 'Gazette en français', charge: 'Une page obtenue utilise une unité de consultation, même sans résultat.',
    check: 'Consulter le fil de la Gazette', next: 'Consulter la page suivante', checking: 'Consultation…', pageSaved: 'Dernière page enregistrée.',
    busy: 'Une consultation est en cours ou les termes ont changé. Actualisez la page avant de réessayer.',
    unrecorded: 'Une page a été obtenue, mais elle n’a pas pu être enregistrée.', unavailable: 'Le fil de la Gazette est indisponible pour cette consultation.',
    quota: 'Cet espace a atteint sa limite de consultations.', uncertain: 'La consultation n’a pas pu être confirmée. Elle a peut-être utilisé une unité de consultation.',
    operation: 'Identifiant de l’opération', month: 'Mois de facturation', never: 'En veille — aucune consultation terminée pour le moment.',
    pending: 'En veille — aucune consultation terminée pour le moment.',
    blocked: 'Ce terme contient une exclusion. Les vérifications de la Gazette ne peuvent pas appliquer d’exclusions; la vérification est bloquée jusqu’à la modification des termes.',
    baselineRequired: 'Le curseur du fil source nécessite un nouveau relevé de référence.', resetAction: 'Démarrer un nouveau relevé du fil source', reset: 'Le nouveau relevé peut être consulté.',
    feedOnly: 'Cette page locale présente uniquement le fil source; elle ne fait pas autorité. L’exhaustivité officielle et l’état actuel de la source officielle ne sont pas vérifiés indépendamment.',
    baseline: 'Relevé de référence de ce fil source uniquement. « Ajouté » signifie observé pour la première fois dans ce relevé.', partial: 'D’autres pages sont disponibles.',
    noMatches: 'Aucune correspondance dans les pages vérifiées jusqu’ici; cela ne prouve pas qu’il n’y a eu aucun changement',
    gapCount: (count: number) => `Page partielle du fil source : ${count} lacune${count === 1 ? '' : 's'} connue${count === 1 ? '' : 's'} dans les observations.`,
    quiet: 'Vérifié — aucun résultat dans les éditions couvertes.', baselineEmpty: 'Aucun résultat correspondant dans le relevé des archives.',
    notCheckedYet: 'Aucune consultation — les termes enregistrés ne sont pas suivis.',
    partialCheck: 'Consultation partielle — certaines observations du fil source peuvent être incomplètement représentées. Les références enregistrées ne sont pas touchées. Réessayez.',
    checkedAt: 'Consultation', part: 'Partie', edition: 'édition répertoriée localement', editions: 'éditions répertoriées localement', latest: 'dernière date indiquée localement', coverage: 'Éditions retournées lors de cette vérification',
    coverageToggle: 'Éditions consultées',
    added: 'Le fil source signale : ajouté', firstObserved: 'Première observation dans le relevé de référence de ce fil source (le fil source signale : ajouté; pas une nouvelle publication)',
    corrected: 'Le fil source signale : corrigé', removed: 'Le fil source signale : retiré', sourcePublicationDate: 'Date de publication indiquée par la source', published: 'Publié',
    observed: 'Observé par le fil source', matched: 'Les métadonnées mises à jour correspondent à', previous: 'Correspondait à', both: 'Les deux versions des métadonnées correspondent à',
    lost: 'La version révisée ne correspond plus au terme.', why: 'Raison de la correspondance',
    saveReference: 'Enregistrer pour la note', savedReference: 'Enregistré pour la note', referenceSaved: 'Source enregistrée pour la note.',
    addToBrief: 'Ajouter à la note de breffage', addingToBrief: 'Ajout…', addToBriefFailed: 'Impossible d’ajouter cet événement de la Gazette. Actualisez la page et réessayez.',
    stale: 'Cette page a changé. Utilisez le dernier résultat de la Gazette.',
  },
};

type Language = keyof typeof copy;
export type GazetteResponse = WorkspaceRetrievalFailure | { state: 'termsSaved' | 'pageSaved' | 'referenceSaved' | 'baselineRequired'
  | 'reset' | 'stale' | 'invalid' | 'unrecorded' | 'busy' };
export type GazetteAddResponse = { state: 'addFailed' };

export function GazetteTerms({ language, watches, states, destination, disabled }: {
  language: Language; watches: GazetteWatch[]; states: PolicyWatchState[]; destination: string; disabled: boolean;
}) {
  const t = copy[language];
  const id = useId();
  const fetcher = useFetcher<GazetteResponse>();
  const busy = fetcher.state !== 'idle';
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (fetcher.data?.state === 'termsSaved') setConfirming(false); }, [fetcher.data]);
  if (disabled) return null;
  const submittedTerm = (form: FormData, language: 'en' | 'fr') => String(form.get(language === 'en' ? 'termEn' : 'termFr') ?? '').trim();
  function submit(event: React.FormEvent<HTMLFormElement>) {
    if (busy) { event.preventDefault(); return; }
    if (confirming) return;
    const form = new FormData(event.currentTarget);
    const changed = watches.some(watch => {
      const submitted = submittedTerm(form, watch.language);
      return submitted !== '' && submitted !== watch.term;
    });
    if (changed) { event.preventDefault(); setConfirming(true); }
  }
  return <details className="gazette-terms-disclosure">
    <summary>{t.terms}</summary>
    <div className="gazette-terms-body">
      <p className="muted" id={`${id}-hint`}>{t.termsHint}</p>
      <fetcher.Form method="post" action={destination} className="workspace-form gazette-terms-form" aria-label={t.terms}
        onSubmit={submit}>
        <input type="hidden" name="intent" value="terms" />
        <div className="workspace-note-fields" key={JSON.stringify(watches.map(watch => watch.version))}>
          <label htmlFor={`${id}-en`}>{t.enTerm}</label>
          <Input id={`${id}-en`} name="termEn" lang="en"
            defaultValue={states.find(state => state.language === 'en')?.term}
            maxLength={300} size="touch" aria-describedby={`${id}-hint`} />
          <label htmlFor={`${id}-fr`}>{t.frTerm}</label>
          <Input id={`${id}-fr`} name="termFr" lang="fr"
            defaultValue={states.find(state => state.language === 'fr')?.term}
            maxLength={300} size="touch" aria-describedby={`${id}-hint`} />
        </div>
        {confirming && <div className="gazette-confirm" role="alert">
          <p>{t.confirmReplace}</p>
          <Button type="button" variant="outline" size="touch" onPress={() => setConfirming(false)}>{t.cancel}</Button>
        </div>}
        <Button type="submit" size="touch" aria-disabled={busy || undefined}>
          {busy ? t.saving : confirming ? t.confirm : t.saveTerms}
        </Button>
      </fetcher.Form>
      {!busy && fetcher.data && <p role="status">{t[fetcher.data.state]}</p>}
    </div>
  </details>;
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
    <fetcher.Form method="post" action={destination} onSubmit={event => { if (busy) event.preventDefault(); }}>
      <LaneInputs watch={watch} intent="check" />
      <Button type="submit" size="touch" aria-disabled={busy || undefined}>{busy ? t.checking : watch.page?.hasMore ? t.next : t.check}</Button>
    </fetcher.Form>
    {result && <p role="status">{t[result.state]}{['uncertain', 'unavailable', 'quota'].includes(result.state) && <> {t.partialCheck}</>}{result.state === 'uncertain' && <>
      {result.operationId && <> {t.operation} <code>{result.operationId}</code></>}
      {result.month && <> · {t.month} <code>{result.month}</code></>}
    </>}</p>}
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
    {!busy && fetcher.data && <p role="status">{t[fetcher.data.state]}</p>}
  </fetcher.Form>;
}

function AddToBrief({ destination, watch, pageId, eventKey, language }: {
  destination: string; watch: GazetteWatch; pageId: string; eventKey: string; language: Language;
}) {
  const t = copy[language];
  const fetcher = useFetcher<GazetteAddResponse>();
  const busy = fetcher.state !== 'idle';
  return <fetcher.Form method="post" action={destination} onSubmit={event => { if (busy) event.preventDefault(); }}>
    <LaneInputs watch={watch} intent="add-reference-to-brief" />
    <input type="hidden" name="pageId" value={pageId} />
    <input type="hidden" name="eventKey" value={eventKey} />
    <Button type="submit" variant="outline" size="touch" aria-disabled={busy || undefined}>
      {busy ? t.addingToBrief : t.addToBrief}
    </Button>
    {!busy && fetcher.data?.state === 'addFailed' && <p role="alert">{t.addToBriefFailed}</p>}
  </fetcher.Form>;
}

function eventCanBeAddedToBrief(event: GazettePage['events'][number], watch: GazetteWatch, page: GazettePage, canAddToBrief: boolean) {
  return canAddToBrief && page.language === watch.language && watch.pageId !== null && watch.pageId.length > 0 && watch.version.length > 0
    && event.eventKey.length > 0 && event.durableIdentity !== undefined && event.durableIdentity.position > 0;
}

function GazetteResults({ watch, page, language, canSave, canAddToBrief, savedKeys, destination }: {
  watch: GazetteWatch; page: GazettePage; language: Language; canSave: boolean; canAddToBrief: boolean;
  savedKeys: string[]; destination: string;
}) {
  const t = copy[language];
  const gapCount = page.gapCount ?? 0;
  return <div className="gazette-results">
    <p className="gazette-checked">{t.checkedAt} <time dateTime={page.checkedAt}>{watchTime(page.checkedAt, language)}</time></p>
    {page.baseline && <p className="gazette-baseline">{t.baseline}</p>}
    {page.hasMore && <p className="gazette-partial">{t.partial}</p>}
    {gapCount > 0 && <p role="status" className="gazette-gap">{t.gapCount(gapCount)}</p>}
    <details className="gazette-editions">
      <summary>{t.coverageToggle}</summary>
      <dl className="gazette-coverage" aria-label={t.coverage}>{page.editions.map(edition => <div key={edition.part}>
        <dt>{t.part} {edition.part}</dt><dd>{edition.editionCount} {edition.editionCount === 1 ? t.edition : t.editions} · {t.latest} <time dateTime={edition.latest}>{watchTime(edition.latest, language)}</time></dd>
      </div>)}</dl>
    </details>
    {page.events.length ? <ul className="watch-events">{page.events.map(event => {
      const addable = eventCanBeAddedToBrief(event, watch, page, canAddToBrief);
      return <li key={event.eventKey}>
        <p className="gazette-event-head"><strong>{page.baseline && event.kind === 'added' ? t.firstObserved : t[event.kind]}</strong> · {t.part} {event.part}</p>
        <p className="gazette-event-title" lang={page.language}><a href={event.citationUrl} target="_blank" rel="noopener noreferrer">{event.label}</a></p>
        <p className="muted gazette-event-meta">{t.sourcePublicationDate} <time dateTime={event.publicationDate}>{watchTime(event.publicationDate, language)}</time> · {t.observed} <time dateTime={event.observedAt}>{watchTime(event.observedAt, language)}</time></p>
        <p className="muted gazette-event-why">{t.why} · {event.matches.before ? event.matches.after ? t.both : t.previous : t.matched} <q lang={watch.language}>{watch.term}</q>.
          {event.kind === 'corrected' && event.matches.before && !event.matches.after && ` ${t.lost}`}</p>
        {(canSave || addable) && <div className="gazette-event-actions">
          {canSave && <SaveReference destination={destination} watch={watch} eventKey={event.eventKey} language={language} saved={savedKeys.includes(event.eventKey)} />}
          {addable && watch.pageId !== null && <AddToBrief destination={destination} watch={watch} pageId={watch.pageId} eventKey={event.eventKey} language={language} />}
        </div>}
      </li>;
    })}</ul> : gapCount === 0 ? <p className="gazette-no-matches">{t.noMatches}</p> : null}
    <p className="muted gazette-attribution" lang="en">{page.attribution}</p>
  </div>;
}

export function GazetteLanes({ watches, states, savedKeys, language, destination, canCheck, canSave, canAddToBrief }: {
  watches: GazetteWatch[]; states: PolicyWatchState[]; savedKeys: string[]; language: Language; destination: string;
  canCheck: boolean; canSave: boolean; canAddToBrief: boolean;
}) {
  const t = copy[language];
  const checkable = canCheck && states.some(state => state.kind === 'watching'
    && watches.some(watch => watch.language === state.language));
  return <div className="gazette-lanes">
    <p role="note" className="gazette-feed-only">{t.feedOnly}</p>
    {checkable && <p className="muted gazette-charge">{t.charge}</p>}
    {states.map(state => {
      const watch = watches.find(item => item.language === state.language);
      const effective: PolicyWatchStateKind = !canCheck && state.kind === 'watching' ? 'saved-not-watching' : state.kind;
      const exclusionState = effective === 'not-watching-exclusions' || effective === 'watching-with-exclusions';
      return <article className="gazette-lane" key={`${state.language}:${state.laneVersion ?? 'saved'}`}>
        <header className="gazette-lane-head">
          <div>
            <h3>{t[state.language]}</h3>
            <p className="gazette-lane-term" lang={state.language}><q>{state.term}</q></p>
          </div>
          <WatchStateBadge state={effective} language={language} />
        </header>
        {exclusionState && <p className="muted gazette-lane-reason">{t.blocked}</p>}
        {effective === 'watching' && canCheck && watch && !watch.page && <p className="muted">{t.notCheckedYet}</p>}
        {effective === 'saved-not-watching' && canCheck && <p className="muted">{t.notCheckedYet}</p>}
        {effective === 'watching' && canCheck && watch && <CheckLane language={language} watch={watch} destination={destination} />}
        {watch?.page && <GazetteResults watch={watch} page={watch.page} language={language} canSave={canSave}
          canAddToBrief={canAddToBrief} savedKeys={savedKeys} destination={destination} />}
      </article>;
    })}
  </div>;
}
