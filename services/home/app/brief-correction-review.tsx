import { useId } from 'react';
import { Link, useFetcher } from 'react-router';
import type { createPolicyBriefCorrections } from '../../../src/web/policy-brief-corrections.server';
import type { PolicyFileEventPageCursor } from '../../../src/web/policy-file-events.server';
import { isOfficialGazetteUrl } from '../../../src/web/policy-gazette';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { NativeSelect } from '../components/ui/native-select';
import { formatSavedBriefTime, savedBriefCopy } from './saved-brief-copy';

type Language = 'en' | 'fr';
type Review = Awaited<ReturnType<ReturnType<typeof createPolicyBriefCorrections>['readBriefReview']>>;

export type BriefCorrectionCandidate = {
  position: number;
  nativeId: string;
  language: Language;
  publicationDate?: string | null;
  historyCursor: PolicyFileEventPageCursor;
};

type ReviewEvent = BriefCorrectionCandidate & { citation?: string | null };
type ReviewFailure = 'invalid' | 'forbidden' | 'unavailable';
type BriefAttestationResult = { intent: 'attest-correction'; state: 'attested' | 'already-attested' | ReviewFailure };
type BriefCorrectionSaveResult = { intent: 'save-correction'; state: 'saved' | 'already-saved' | ReviewFailure };
export type BriefReviewActionResult = BriefAttestationResult | BriefCorrectionSaveResult;

function historyHref(fileHref: string, event: BriefCorrectionCandidate) {
  const [path, search] = fileHref.split('?');
  const query = new URLSearchParams(search);
  query.set('historyCursor', JSON.stringify(event.historyCursor));
  return `${path}?${query}#policy-file-event-${event.position}`;
}

function eventLabel(event: ReviewEvent, language: Language) {
  const t = savedBriefCopy[language].review;
  return [event.citation || event.nativeId, t.edition[event.language], event.publicationDate, t.event(event.position)]
    .filter(Boolean).join(' · ');
}

function EventLink({ event, fileHref, language }: { event: ReviewEvent; fileHref: string; language: Language }) {
  return <Link to={historyHref(fileHref, event)}>{eventLabel(event, language)}</Link>;
}

export function BriefCorrectionReview({ review, candidates, language, fileHref, destination, actionResult }: {
  review: Omit<Review, 'corrections'> & { corrections: Omit<Review['corrections'][number], 'actorUserId' | 'basis'>[] };
  candidates: readonly BriefCorrectionCandidate[];
  language: Language;
  fileHref: string;
  destination: string;
  actionResult?: BriefReviewActionResult;
}) {
  const t = savedBriefCopy[language].review;
  const id = useId();
  const fetcher = useFetcher<BriefAttestationResult>();
  const save = useFetcher<BriefCorrectionSaveResult>();
  const saveState = (save.data ?? (actionResult?.intent === 'save-correction' ? actionResult : undefined))?.state;
  const savePending = save.state !== 'idle';
  const state = (fetcher.data ?? (actionResult?.intent === 'attest-correction' ? actionResult : undefined))?.state;
  const pending = fetcher.state !== 'idle';
  const success = state === 'attested' || state === 'already-attested';

  return <section className="workspace-section" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}>{t.title}</h2>
    {review.needsCorrection && <p>{t.notice}</p>}
    <details className="policy-brief-disclosure">
      <summary className="min-h-11">{t.scope}</summary>
      <p>{t.limit}</p>
    </details>
    {review.corrections.length > 0 && <>
      <h3>{t.trace}</h3>
      <p>{t.boundary}</p>
      {review.canAttest && <p id={`${id}-save-hint`}>{t.saveHint}</p>}
      <ul className="workspace-list">
        {review.corrections.map(({ oldEvent, newEvent, proofUrl, reason, attestedAt }) =>
          <li key={`${oldEvent.position}:${newEvent.position}`}>
            <dl>
              <dt>{t.original}</dt><dd><EventLink event={oldEvent} fileHref={fileHref} language={language} /></dd>
              <dt>{t.correction}</dt><dd><EventLink event={newEvent} fileHref={fileHref} language={language} /></dd>
              <dt>{t.proof}</dt><dd className="break-all">
                {isOfficialGazetteUrl(proofUrl) ? <a href={proofUrl} rel="noreferrer">{proofUrl}</a> : proofUrl}
              </dd>
              <dt>{t.reason}</dt><dd className="break-words">{reason}</dd>
              <dt>{t.attestedAt}</dt><dd><time dateTime={new Date(attestedAt).toISOString()}>{formatSavedBriefTime(attestedAt, language)}</time></dd>
            </dl>
            {review.canAttest && <save.Form method="post" action={destination} aria-label={`${t.save}: ${eventLabel(newEvent, language)}`}>
              <input type="hidden" name="intent" value="save-correction" />
              <input type="hidden" name="oldPosition" value={oldEvent.position} />
              <input type="hidden" name="correctionPosition" value={newEvent.position} />
              <Button type="submit" size="touch" aria-describedby={`${id}-save-hint`} pending={savePending} pendingLabel={t.saving}>{t.save}</Button>
            </save.Form>}
          </li>
        )}
      </ul>
      <p role="status">{!savePending && (saveState === 'saved' ? t.saved : saveState === 'already-saved' ? t.alreadySaved : '')}</p>
      <p role="alert">{!savePending && (saveState === 'invalid' ? t.saveInvalid
        : saveState === 'unavailable' ? t.saveUnavailable : saveState === 'forbidden' ? t.saveForbidden : '')}</p>
    </>}
    {review.canAttest && (review.citedEvents.length === 0 ? <p>{t.noCitedEvents}</p> :
      <details className="policy-brief-disclosure">
        <summary className="min-h-11"><span id={`${id}-attest`}>{t.formTitle}</span></summary>
        <details>
          <summary className="min-h-11">{t.original}</summary>
          <ul>
            {review.citedEvents.map(event => <li key={event.position}><EventLink event={event} fileHref={fileHref} language={language} /></li>)}
          </ul>
        </details>
        <details>
          <summary className="min-h-11">{t.candidates}</summary>
          <p>{t.candidateLimit}</p>
          {candidates.length === 0 ? <p>{t.noCandidates}</p> : <ul>
            {candidates.map(event => <li key={event.position}><EventLink event={event} fileHref={fileHref} language={language} /></li>)}
          </ul>}
        </details>
        {candidates.length > 0 && <fetcher.Form method="post" action={destination} className="workspace-form" aria-labelledby={`${id}-attest`}>
          <p id={`${id}-hint`}>{t.formHint}</p>
          <input type="hidden" name="intent" value="attest-correction" />
          <label htmlFor={`${id}-original`}>{t.original} ({t.required.toLowerCase()})</label>
          <NativeSelect id={`${id}-original`} name="oldPosition" defaultValue="" required size="touch">
            <option value="" disabled>{t.selectOriginal}</option>
            {review.citedEvents.map(event => <option key={event.position} value={event.position}>{eventLabel(event, language)}</option>)}
          </NativeSelect>
          <label htmlFor={`${id}-correction`}>{t.candidates} ({t.required.toLowerCase()})</label>
          <NativeSelect id={`${id}-correction`} name="correctionPosition" defaultValue="" required size="touch">
            <option value="" disabled>{t.selectCorrection}</option>
            {candidates.map(event => <option key={event.position} value={event.position}>{eventLabel(event, language)}</option>)}
          </NativeSelect>
          <label htmlFor={`${id}-proof`}>{t.proofLabel}</label>
          <Input id={`${id}-proof`} name="proofUrl" type="url" required autoCapitalize="none" spellCheck={false}
            maxLength={1500} size="touch" aria-describedby={`${id}-hint`} />
          <label htmlFor={`${id}-reason`}>{t.reasonLabel}</label>
          <Input id={`${id}-reason`} name="reason" required maxLength={500} size="touch" aria-describedby={`${id}-hint`} />
          <Button type="submit" size="touch" pending={pending} pendingLabel={t.pending}>{t.submit}</Button>
        </fetcher.Form>}
      </details>)}
    <p role="status">{!pending && success ? state === 'attested' ? t.attested : t.alreadyAttested : ''}</p>
    <p role="alert">{!pending && state && !success ? t[state] : ''}</p>
  </section>;
}
