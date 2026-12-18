import { useEffect, useId, useRef, useState } from 'react';
import { Link, useFetcher, useLocation } from 'react-router';
import type { PolicyCriteria, PolicyCriteriaRecord, PolicyCriteriaRevision } from '../../../src/web/policy-criteria';
import type { PolicyCriteriaPreview } from '../../../src/web/policy-criteria.server';
import { Button, buttonVariants } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Textarea } from '../components/ui/textarea';

type Language = 'en' | 'fr';

export type CriteriaActionResult =
  | { state: 'previewed'; preview: PolicyCriteriaPreview }
  | { state: 'saved'; revision: PolicyCriteriaRevision; headVersion: number; changed: boolean; replayed: boolean; nextOperationId: string }
  | { state: 'invalid'; fields?: string[] }
  | { state: 'ack-required' | 'stale' | 'forbidden' | 'unavailable' | 'not-found' };

export const criteriaCopy = {
  en: {
    heading: 'Edit criteria for this file', intro: 'Changes create an audited criteria revision on this same file. The title, file ID, links, event history, saved evidence and briefs stay as they are.',
    back: 'Return to file', fileId: 'File ID', revision: 'Current criteria revision', version: 'Head version', sequence: 'Revision number', actor: 'Changed by', operation: 'Operation ID', reason: 'Change reason', createdAt: 'Recorded at',
    question: 'Policy question', questionHint: 'What does your team need to find out or follow?', termEn: 'English positive term', termFr: 'French positive term',
    termsGroup: 'Positive terms', termsHint: 'Use one literal phrase per language. Leave a language empty if it is not part of this rule.',
    exclusionsEn: 'English exclusions', exclusionsFr: 'French exclusions', exclusionsHint: 'Optional: up to five phrases, one per line. Exclusions without a positive term are not valid.',
    reasonRequired: 'Change reason (required)', reasonHint: 'This reason is stored with the criteria revision audit.',
    preview: 'Preview local history', previewing: 'Checking local history…', save: 'Save criteria', saving: 'Saving criteria…',
    scope: 'Local-only preview', previewBoundary: 'This preview reads only retained Home D1 history for this file, in the bounded window shown below. It uses zero retrieval units and does not contact a source or establish live coverage.',
    partial: 'Partial and incomplete preview — not a live check or an all-clear.', unavailableHistory: 'No retained event history is available for this file in the selected window (0 days). No preview or all-clear has been established.',
    window: 'Exact preview window', days: 'Days available', retainedFrom: 'Earliest retained event', retainedEvents: 'Retained events in window', currentMatches: 'Known matches on the current saved criteria', retainedMatches: 'Known retained match events',
    added: 'Added matches', removed: 'Removed matches', unknown: 'Unknown', unchanged: 'The criteria are unchanged; the service reports no rule delta.',
    gapsHeading: 'Known preview gaps', gaps: [
      'Nonmatching source candidates are not retained in Home history.',
      'Source content is not retained in Home history, so proposed criteria cannot be re-evaluated locally.',
      'Exact added and removed match counts are unknown; this preview is incomplete.',
    ], generalGap: 'The local projection does not contain enough information to establish a complete rule delta.',
    unchangedGap: 'The criteria are unchanged, so there is no criteria delta to estimate; this local view says nothing about live source coverage.',
    futureOnlyLabel: 'I understand this change is future-only: future monitoring can start only from the current source cursor; no historical backfill will run. A partial, unavailable or skipped preview establishes no complete preview and no all-clear. Coverage remains not checked / not monitored until a real source check completes. Saving does not start a check or send notifications.',
    ackRequired: 'Check the acknowledgement before saving. No criteria were changed.',
    invalid: 'Check the highlighted fields and try again.', fieldInvalid: 'Check this value against the limits shown in its label or help text.',
    stale: 'These criteria changed in another session. Your entries are still here; reload the current criteria and review them before trying again. Nothing was overwritten.',
    reload: 'Reload current criteria', forbidden: 'Your role cannot preview or change criteria for this file.', notFound: 'This file or its criteria revision is no longer available.',
    unavailable: 'The local preview or save is unavailable. Your entries remain on this page; no change was confirmed.',
    previewed: 'Local history preview ready. It is partial and is not an all-clear.', saved: 'Criteria updated on this same file. File ID, history and links are unchanged. No check, backfill or notification was started.',
    unchangedSave: 'The criteria are unchanged; the current revision remains in place.',
    currentAudit: 'Current revision audit', coverage: 'Coverage', notChecked: 'Coverage for this criteria revision is not checked / not monitored until a real source check completes.',
    noTerms: 'No positive term is set.', noExclusions: 'None',
  },
  fr: {
    heading: 'Modifier les critères de ce dossier', intro: 'Les changements créent une révision de critères auditée sur ce même dossier. Le titre, l’identifiant, les liens, l’historique des événements, les sources enregistrées et les notes de breffage restent inchangés.',
    back: 'Retour au dossier', fileId: 'Identifiant du dossier', revision: 'Révision actuelle des critères', version: 'Version de tête', sequence: 'Numéro de révision', actor: 'Modifié par', operation: 'Identifiant de l’opération', reason: 'Motif du changement', createdAt: 'Consigné le',
    question: 'Question à étudier', questionHint: 'Que doit découvrir ou suivre votre équipe?', termEn: 'Terme positif en anglais', termFr: 'Terme positif en français',
    termsGroup: 'Termes positifs', termsHint: 'Utilisez une expression littérale par langue. Laissez une langue vide si elle ne fait pas partie de cette règle.',
    exclusionsEn: 'Exclusions en anglais', exclusionsFr: 'Exclusions en français', exclusionsHint: 'Facultatif : jusqu’à cinq expressions, une par ligne. Les exclusions sans terme positif ne sont pas valides.',
    reasonRequired: 'Motif du changement (obligatoire)', reasonHint: 'Ce motif est conservé dans l’audit de la révision des critères.',
    preview: 'Prévisualiser l’historique local', previewing: 'Vérification de l’historique local…', save: 'Enregistrer les critères', saving: 'Enregistrement des critères…',
    scope: 'Aperçu local seulement', previewBoundary: 'Cet aperçu consulte uniquement l’historique conservé dans Home D1 pour ce dossier, dans la période limitée indiquée ci-dessous. Il utilise zéro unité de consultation, ne contacte aucune source et n’établit pas la couverture en direct.',
    partial: 'Aperçu partiel et incomplet — ce n’est ni une vérification en direct ni un bilan sans changement.', unavailableHistory: 'Aucun historique d’événement conservé n’est disponible pour ce dossier dans la période choisie (0 jour). Aucun aperçu ni bilan sans changement n’a été établi.',
    window: 'Période exacte de l’aperçu', days: 'Jours disponibles', retainedFrom: 'Événement conservé le plus ancien', retainedEvents: 'Événements conservés dans la période', currentMatches: 'Correspondances connues selon les critères enregistrés actuels', retainedMatches: 'Événements correspondants conservés connus',
    added: 'Correspondances ajoutées', removed: 'Correspondances retirées', unknown: 'Inconnu', unchanged: 'Les critères sont inchangés; le service ne signale aucun écart de règle.',
    gapsHeading: 'Lacunes connues de l’aperçu', gaps: [
      'Les éléments sources non correspondants ne sont pas conservés dans l’historique Home.',
      'Le contenu source n’est pas conservé dans l’historique Home; les critères proposés ne peuvent donc pas être réévalués localement.',
      'Le nombre exact de correspondances ajoutées et retirées est inconnu; cet aperçu est incomplet.',
    ], generalGap: 'La projection locale ne contient pas assez d’information pour établir un écart de règle complet.',
    unchangedGap: 'Les critères sont inchangés; il n’y a donc aucun écart de critères à estimer. Cette vue locale ne dit rien sur la couverture des sources en direct.',
    futureOnlyLabel: 'Je comprends que ce changement ne s’applique qu’à l’avenir : la veille future ne peut commencer qu’au curseur actuel de la source; aucun rattrapage historique ne sera effectué. Un aperçu partiel, indisponible ou omis n’établit aucun aperçu complet ni bilan sans changement. La couverture reste non vérifiée / non surveillée jusqu’à la fin d’une véritable vérification de source. L’enregistrement ne lance aucune vérification et n’envoie aucune notification.',
    ackRequired: 'Cochez la confirmation avant l’enregistrement. Aucun critère n’a été modifié.',
    invalid: 'Vérifiez les champs indiqués et réessayez.', fieldInvalid: 'Vérifiez la valeur selon les limites indiquées dans son libellé ou son aide.',
    stale: 'Ces critères ont changé dans une autre session. Vos réponses sont conservées ici; rechargez les critères actuels et vérifiez-les avant de réessayer. Rien n’a été remplacé.',
    reload: 'Recharger les critères actuels', forbidden: 'Votre rôle ne permet pas de prévisualiser ou de modifier les critères de ce dossier.', notFound: 'Ce dossier ou sa révision de critères n’est plus disponible.',
    unavailable: 'L’aperçu local ou l’enregistrement est indisponible. Vos réponses restent sur cette page; aucun changement n’a été confirmé.',
    previewed: 'Aperçu de l’historique local prêt. Il est partiel et ne constitue pas un bilan sans changement.', saved: 'Critères mis à jour sur ce même dossier. L’identifiant, l’historique et les liens sont inchangés. Aucune vérification, aucun rattrapage ni aucune notification n’a été déclenché.',
    unchangedSave: 'Les critères sont inchangés; la révision actuelle est conservée.',
    currentAudit: 'Audit de la révision actuelle', coverage: 'Couverture', notChecked: 'La couverture de cette révision des critères n’est pas vérifiée / surveillée avant la fin d’une véritable vérification de source.',
    noTerms: 'Aucun terme positif défini.', noExclusions: 'Aucune',
  },
} as const;

function displayTime(timestamp: number, language: Language) {
  return new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  }).format(timestamp);
}

function auditRows(record: PolicyCriteriaRecord, fileId: string, language: Language) {
  const t = criteriaCopy[language];
  const revision = record.revision;
  return <dl className="policy-setup-summary">
    <div><dt>{t.fileId}</dt><dd><code>{fileId}</code></dd></div>
    <div><dt>{t.revision}</dt><dd><code>{revision.revisionId}</code></dd></div>
    <div><dt>{t.version}</dt><dd>{record.headVersion}</dd></div>
    <div><dt>{t.sequence}</dt><dd>{revision.sequence}</dd></div>
    <div><dt>{t.actor}</dt><dd>{revision.actorUserId ?? '—'}</dd></div>
    <div><dt>{t.operation}</dt><dd><code>{revision.operationId}</code></dd></div>
    <div><dt>{t.reason}</dt><dd>{revision.reason}</dd></div>
    <div><dt>{t.createdAt}</dt><dd><time dateTime={new Date(revision.createdAt).toISOString()}>{displayTime(revision.createdAt, language)}</time></dd></div>
  </dl>;
}

function exclusionText(values: string[], empty: string) {
  return values.length ? values.join(', ') : empty;
}

export function PolicyFileCriteriaSummary({ record, fileId, language }: {
  record: PolicyCriteriaRecord; fileId: string; language: Language;
}) {
  const t = criteriaCopy[language];
  const criteria = record.revision.criteria;
  return <>
    <dl className="policy-setup-summary">
      <div><dt>{t.question}</dt><dd>{criteria.question || '—'}</dd></div>
      <div><dt>{t.termEn}</dt><dd lang="en">{criteria.termEn || t.noTerms}</dd></div>
      <div><dt>{t.exclusionsEn}</dt><dd lang="en">{exclusionText(criteria.exclusionsEn, t.noExclusions)}</dd></div>
      <div><dt>{t.termFr}</dt><dd lang="fr">{criteria.termFr || t.noTerms}</dd></div>
      <div><dt>{t.exclusionsFr}</dt><dd lang="fr">{exclusionText(criteria.exclusionsFr, t.noExclusions)}</dd></div>
      <div><dt>{t.coverage}</dt><dd>{t.notChecked}</dd></div>
    </dl>
    <h3>{t.currentAudit}</h3>
    {auditRows(record, fileId, language)}
  </>;
}

type CriteriaField = keyof PolicyCriteria;

export function PolicyFileCriteriaEditor({ record: initialRecord, fileId, fileTitle, language, operationId, action }: {
  record: PolicyCriteriaRecord; fileId: string; fileTitle: string; language: Language; operationId: string; action: string;
}) {
  const t = criteriaCopy[language];
  const id = useId();
  const location = useLocation();
  const fetcher = useFetcher<CriteriaActionResult>();
  const [record, setRecord] = useState(initialRecord);
  const [criteria, setCriteria] = useState<PolicyCriteria>(initialRecord.revision.criteria);
  const [exclusionsEn, setExclusionsEn] = useState(initialRecord.revision.criteria.exclusionsEn.join('\n'));
  const [exclusionsFr, setExclusionsFr] = useState(initialRecord.revision.criteria.exclusionsFr.join('\n'));
  const [reason, setReason] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [preview, setPreview] = useState<PolicyCriteriaPreview | null>(null);
  const [notice, setNotice] = useState<CriteriaActionResult['state'] | 'unchanged' | null>(null);
  const [invalidFields, setInvalidFields] = useState<string[]>([]);
  const [nextOperationId, setNextOperationId] = useState(operationId);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const pendingIntent = fetcher.formData?.get('intent');
  const busy = fetcher.state !== 'idle';

  useEffect(() => {
    if (busy || !fetcher.data) return;
    const result = fetcher.data;
    setNotice(result.state);
    if (result.state === 'previewed') {
      setPreview(result.preview);
      setInvalidFields([]);
    } else if (result.state === 'saved') {
      setNotice(result.changed ? 'saved' : 'unchanged');
      setRecord({ revision: result.revision, headVersion: result.headVersion });
      setCriteria(result.revision.criteria);
      setExclusionsEn(result.revision.criteria.exclusionsEn.join('\n'));
      setExclusionsFr(result.revision.criteria.exclusionsFr.join('\n'));
      setNextOperationId(result.nextOperationId);
      setReason('');
      setAcknowledged(false);
      setPreview(null);
      setInvalidFields([]);
    } else if (result.state === 'invalid') {
      setInvalidFields(result.fields ?? []);
    }
  }, [busy, fetcher.data]);

  useEffect(() => {
    if (!notice) return;
    if (notice === 'previewed') {
      previewRef.current?.focus();
      return;
    }
    if (notice === 'invalid') {
      const first = invalidFields[0];
      const field = first ? document.getElementById(`${id}-${first}`) : null;
      if (field) {
        field.focus();
        return;
      }
    }
    noticeRef.current?.focus();
  }, [id, invalidFields, notice]);

  const params = new URLSearchParams(location.search);
  params.set('criteria', 'edit');
  const reloadHref = `${location.pathname}?${params.toString()}`;
  const backParams = new URLSearchParams(location.search);
  backParams.delete('criteria');
  const backHref = `${location.pathname}${backParams.size ? `?${backParams.toString()}` : ''}`;
  const fieldId = (name: string) => `${id}-${name}`;
  const issueText = (name: string) => {
    if (!invalidFields.includes(name)) return undefined;
    return name === 'question' ? (language === 'fr' ? 'La question dépasse 2 000 caractères.' : 'The question exceeds 2,000 characters.')
      : name.startsWith('exclusions') ? t.fieldInvalid : name === 'reason' ? t.reasonRequired : t.fieldInvalid;
  };
  const describedBy = (name: string, hint: string) => issueText(name) ? `${fieldId(`${name}-hint`)} ${fieldId(`${name}-error`)}` : fieldId(`${name}-hint`);
  const invalidatePreview = () => {
    setPreview(null);
    setNotice(null);
    setInvalidFields([]);
    setAcknowledged(false);
  };
  function updateCriteria<Field extends CriteriaField>(name: Field, value: PolicyCriteria[Field]) {
    setCriteria(current => ({ ...current, [name]: value }));
    invalidatePreview();
  }
  const fieldError = (name: string) => {
    const text = issueText(name);
    return text ? <p id={fieldId(`${name}-error`)} className="workspace-field-error">{text}</p> : null;
  };
  const noticeText = notice === 'invalid' ? t.invalid
    : notice === 'ack-required' ? t.ackRequired
      : notice === 'stale' ? t.stale
        : notice === 'forbidden' ? t.forbidden
                : notice === 'not-found' ? t.notFound
                  : notice === 'unavailable' ? t.unavailable
                    : notice === 'saved' ? t.saved
                      : notice === 'unchanged' ? t.unchangedSave
                : notice === 'previewed' ? t.previewed : null;
  const announcement = busy ? pendingIntent === 'criteria-preview' ? t.previewing : t.saving : noticeText;
  const errorNotice = !busy && notice !== null && notice !== 'previewed' && notice !== 'saved' && notice !== 'unchanged';

  return <section className="workspace-section policy-criteria" aria-labelledby={`${id}-heading`}>
    <header>
      <h2 id={`${id}-heading`}>{t.heading}</h2>
      <p className="muted">{fileTitle} · {t.fileId}: <code>{fileId}</code></p>
      <p>{t.intro}</p>
      <p className="muted">{t.notChecked}</p>
    </header>

    {announcement && <p ref={noticeRef} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      role={errorNotice ? 'alert' : 'status'} aria-live={errorNotice ? 'assertive' : 'polite'} tabIndex={-1}>
      {announcement}{notice === 'stale' && !busy && <> <Link reloadDocument to={reloadHref}>{t.reload}</Link></>}
    </p>}

    <fetcher.Form method="post" action={action} noValidate aria-labelledby={`${id}-heading`} aria-busy={busy || undefined}
      onSubmit={() => { setNotice(null); setInvalidFields([]); }}>
      <input type="hidden" name="expectedRevisionId" value={record.revision.revisionId} />
      <input type="hidden" name="expectedVersion" value={record.headVersion} />
      <input type="hidden" name="operationId" value={nextOperationId} />

      <label htmlFor={fieldId('question')}>{t.question}</label>
      <p id={fieldId('question-hint')} className="muted">{t.questionHint}</p>
      <Textarea id={fieldId('question')} name="question" rows={3} maxLength={2000} value={criteria.question}
        disabled={busy} onChange={event => updateCriteria('question', event.target.value)} aria-invalid={Boolean(issueText('question')) || undefined}
        aria-describedby={describedBy('question', 'question-hint')} />
      {fieldError('question')}

      <p className="muted" id={fieldId('terms-hint')}>{t.termsHint}</p>
      <fieldset className="grid gap-3 md:grid-cols-2">
        <legend>{t.termsGroup}</legend>
        <div>
          <label htmlFor={fieldId('termEn')}>{t.termEn}</label>
          <Input id={fieldId('termEn')} name="termEn" size="touch" maxLength={300} lang="en" value={criteria.termEn} disabled={busy}
            onChange={event => updateCriteria('termEn', event.target.value)} aria-invalid={Boolean(issueText('termEn')) || undefined}
            aria-describedby={describedBy('termEn', 'terms-hint')} />
          {fieldError('termEn')}
        </div>
        <div>
          <label htmlFor={fieldId('termFr')}>{t.termFr}</label>
          <Input id={fieldId('termFr')} name="termFr" size="touch" maxLength={300} lang="fr" value={criteria.termFr} disabled={busy}
            onChange={event => updateCriteria('termFr', event.target.value)} aria-invalid={Boolean(issueText('termFr')) || undefined}
            aria-describedby={describedBy('termFr', 'terms-hint')} />
          {fieldError('termFr')}
        </div>
      </fieldset>

      <p id={fieldId('exclusions-hint')} className="muted">{t.exclusionsHint}</p>
      <fieldset className="grid gap-3 md:grid-cols-2">
        <legend>{t.exclusionsEn} / {t.exclusionsFr}</legend>
        <div>
          <label htmlFor={fieldId('exclusionsEn')}>{t.exclusionsEn}</label>
          <Textarea id={fieldId('exclusionsEn')} name="exclusionsEn" rows={4} maxLength={1504} lang="en" disabled={busy}
            value={exclusionsEn} onChange={event => { setExclusionsEn(event.target.value); invalidatePreview(); }}
            aria-invalid={Boolean(issueText('exclusionsEn')) || undefined} aria-describedby={describedBy('exclusionsEn', 'exclusions-hint')} />
          {fieldError('exclusionsEn')}
        </div>
        <div>
          <label htmlFor={fieldId('exclusionsFr')}>{t.exclusionsFr}</label>
          <Textarea id={fieldId('exclusionsFr')} name="exclusionsFr" rows={4} maxLength={1504} lang="fr" disabled={busy}
            value={exclusionsFr} onChange={event => { setExclusionsFr(event.target.value); invalidatePreview(); }}
            aria-invalid={Boolean(issueText('exclusionsFr')) || undefined} aria-describedby={describedBy('exclusionsFr', 'exclusions-hint')} />
          {fieldError('exclusionsFr')}
        </div>
      </fieldset>

      <label htmlFor={fieldId('reason')}>{t.reasonRequired}</label>
      <p id={fieldId('reason-hint')} className="muted">{t.reasonHint}</p>
      <Textarea id={fieldId('reason')} name="reason" rows={2} maxLength={1000} required value={reason}
        disabled={busy} onChange={event => { setReason(event.target.value); setNotice(null); setInvalidFields([]); }}
        aria-invalid={issueText('reason') ? 'true' : 'false'} aria-describedby={describedBy('reason', 'reason-hint')} />
      {fieldError('reason')}

      <div className="flex min-h-11 items-start gap-3 py-2">
        <input id={fieldId('future-only')} className="mt-1 size-5 shrink-0" type="checkbox" name="futureOnlyAcknowledged"
          value="yes" checked={acknowledged} disabled={busy}
          onChange={event => { setAcknowledged(event.target.checked); setNotice(null); }} />
        <label htmlFor={fieldId('future-only')}>{t.futureOnlyLabel}</label>
      </div>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" name="intent" value="criteria-preview" size="touch" variant="outline"
          isDisabled={busy} pending={busy && pendingIntent === 'criteria-preview'} pendingLabel={t.previewing}>{t.preview}</Button>
        <Button type="submit" name="intent" value="criteria-save" size="touch"
          isDisabled={busy} pending={busy && pendingIntent === 'criteria-save'} pendingLabel={t.saving}>{t.save}</Button>
      </div>
    </fetcher.Form>

    <section aria-labelledby={`${id}-scope-heading`}>
      <h3 id={`${id}-scope-heading`}>{t.scope}</h3>
      <p>{t.previewBoundary}</p>
      {preview && <section ref={previewRef} tabIndex={-1} className="policy-criteria-preview" aria-labelledby={`${id}-preview-heading`}>
        <h4 id={`${id}-preview-heading`}>{t.partial}</h4>
        <p>{t.partial}</p>
        <p>{t.window}: <time dateTime={preview.window.from}>{preview.window.from}</time> – <time dateTime={preview.window.through}>{preview.window.through}</time></p>
        {(preview.retainedEventCount === 0 || preview.window.days === 0) && <p>{t.unavailableHistory}</p>}
        <dl className="policy-setup-summary">
          <dt>{t.days}</dt><dd>{preview.window.days} / 30</dd>
          {preview.window.retainedHistoryFrom && <><dt>{t.retainedFrom}</dt><dd><time dateTime={preview.window.retainedHistoryFrom}>{preview.window.retainedHistoryFrom}</time></dd></>}
          <dt>{t.retainedEvents}</dt><dd>{preview.retainedEventCount}</dd>
          <dt>{t.currentMatches}</dt><dd>{preview.knownCurrentRevisionMatches}</dd>
          <dt>{t.retainedMatches}</dt><dd>{preview.knownRetainedMatchEvents}</dd>
          <dt>{t.added}</dt><dd>{preview.delta.status === 'unchanged' ? '0' : t.unknown}</dd>
          <dt>{t.removed}</dt><dd>{preview.delta.status === 'unchanged' ? '0' : t.unknown}</dd>
        </dl>
        {preview.delta.status === 'unchanged' && <p>{t.unchanged}</p>}
        <h5>{t.gapsHeading}</h5>
        <ul>{preview.gaps.length ? preview.gaps.map((_, index) => <li key={index}>{t.gaps[index] ?? t.generalGap}</li>)
          : <li>{preview.delta.status === 'unchanged' ? t.unchangedGap : t.generalGap}</li>}</ul>
      </section>}
    </section>

    <section aria-labelledby={`${id}-audit-heading`}>
      <h3 id={`${id}-audit-heading`}>{t.currentAudit}</h3>
      {auditRows(record, fileId, language)}
    </section>
    <p><Link className={buttonVariants({ variant: 'outline', size: 'touch' })} to={backHref}>{t.back}</Link></p>
  </section>;
}
