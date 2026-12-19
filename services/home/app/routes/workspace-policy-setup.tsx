import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type RefObject } from 'react';
import { createSearchParams } from '@chester-hill-solutions/search-params';
import { Form, Link, useFetcher, useLocation, useNavigation, type ShouldRevalidateFunctionArgs } from 'react-router';
import { Button, buttonVariants } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { FeatureDenied } from '../feature-denial';
import { featureMiddleware } from '../middleware.server';
import { Textarea } from '../../components/ui/textarea';
import { setupCopy, type SetupLanguage } from '../policy-setup-copy';
import { PolicySetupEvidence } from '../policy-setup-evidence';
import { PolicySetupSummary } from '../policy-setup-summary';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policySetupHref, workspaceFilesHref } from '../workspace-paths';
import { loadPolicySetup, submitPolicySetup, type PolicySetupAutosaveResponse } from '../workspace-policy-setup.server';
import type { Route } from './+types/workspace-policy-setup';

export const loader = loadPolicySetup;
export const action = submitPolicySetup;
export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.setup')];

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function shouldRevalidate({ formData, currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // Autosave updates one draft in place; revalidating would remount the form and steal typing focus.
  if (formData?.get('intent') === 'autosave' && currentUrl.href === nextUrl.href) return false;
  return defaultShouldRevalidate;
}

export function meta({ location }: Route.MetaArgs) {
  const params = new URLSearchParams(location.search);
  const t = setupCopy[languageFromParams(params)];
  return [{ title: `${params.get('step') === 'review' ? t.reviewTitle : t.editTitle} · CivicSignal` }];
}

type SetupData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;
type SetupActionData = Route.ComponentProps['actionData'];
type SetupError = Exclude<NonNullable<SetupActionData>, PolicySetupAutosaveResponse>;
type EditProps = { language: SetupLanguage; setup: SetupData; result: SetupError | undefined; destination: string; busy: boolean };
type SetupIssue = NonNullable<SetupError['issues']>[number];
type SetupCopy = typeof setupCopy['en'];
const locales = ['en', 'fr'] as const;
const AUTOSAVE_DELAY_MS = 800;
const issueTargets: Record<SetupIssue, string> = {
  title: 'setup-title', question: 'setup-question', termEn: 'termEn', termFr: 'termFr',
  exclusionsEn: 'exclusionsEn', exclusionsFr: 'exclusionsFr',
};
const issueLabels: Record<SetupIssue, keyof Pick<SetupCopy, 'title' | 'question' | 'en' | 'fr' | 'term' | 'exclusions'>> = {
  title: 'title', question: 'question', termEn: 'term', termFr: 'term', exclusionsEn: 'exclusions', exclusionsFr: 'exclusions',
};
function issueLabel(t: SetupCopy, issue: SetupIssue) {
  if (issue === 'termEn') return `${t.en} · ${t.term}`;
  if (issue === 'termFr') return `${t.fr} · ${t.term}`;
  if (issue === 'exclusionsEn') return `${t.en} · ${t.exclusions}`;
  if (issue === 'exclusionsFr') return `${t.fr} · ${t.exclusions}`;
  return t[issueLabels[issue]];
}
function focusField(id: string) {
  const field = document.getElementById(id);
  if (!(field instanceof HTMLElement)) return;
  field.focus();
  field.scrollIntoView({ block: 'center' });
}

type AutosaveFields = { title: string; question: string; termEn: string; termFr: string; exclusionsEn: string; exclusionsFr: string };
type AutosaveErrorKind = 'conflict' | 'invalid' | 'unavailable';

function fieldsFromForm(form: HTMLFormElement): AutosaveFields {
  const read = (name: keyof AutosaveFields) => {
    const field = form.elements.namedItem(name);
    return field && 'value' in field && typeof field.value === 'string' ? field.value : '';
  };
  return { title: read('title'), question: read('question'), termEn: read('termEn'), termFr: read('termFr'),
    exclusionsEn: read('exclusionsEn'), exclusionsFr: read('exclusionsFr') };
}

function autosaveFormData(fields: AutosaveFields, draftId: string, version: number | null) {
  const data = new FormData();
  data.set('intent', 'autosave');
  data.set('draftId', draftId);
  data.set('version', version === null ? '' : String(version));
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

function useSetupAutosave({ setup, destination, enabled, busy, blocked }: {
  setup: SetupData; destination: string; enabled: boolean; busy: boolean; blocked: boolean;
}) {
  const fetcher = useFetcher<PolicySetupAutosaveResponse>();
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const formRef = useRef<HTMLFormElement>(null);
  const versionInputRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const versionRef = useRef<number | null>(setup.saved?.version ?? null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const inFlightRef = useRef(false);
  const seenBusyRef = useRef(false);
  const stoppedRef = useRef(false);
  const processedRef = useRef<PolicySetupAutosaveResponse | null>(null);
  const pendingSubmitRef = useRef<{ submitter: HTMLElement | null } | null>(null);
  const latestFieldsRef = useRef<AutosaveFields | null>(null);
  const sendRef = useRef<() => void>(() => {});
  const keepaliveRef = useRef<() => void>(() => {});
  const destinationRef = useRef(destination);
  destinationRef.current = destination;
  const draftIdRef = useRef(setup.draftId);
  draftIdRef.current = setup.draftId;
  const [status, setStatus] = useState<'saving' | 'saved' | null>(null);
  const [error, setError] = useState<AutosaveErrorKind | null>(null);
  const canAutosaveRef = useRef(false);
  canAutosaveRef.current = enabled && !busy && !blocked && !stoppedRef.current;

  function clearTimer() {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function send() {
    clearTimer();
    if (!canAutosaveRef.current || stoppedRef.current || inFlightRef.current || !dirtyRef.current) return;
    const fields = formRef.current ? fieldsFromForm(formRef.current) : latestFieldsRef.current;
    if (!fields) return;
    latestFieldsRef.current = fields;
    dirtyRef.current = false;
    inFlightRef.current = true;
    seenBusyRef.current = false;
    setStatus('saving');
    setError(current => current === 'conflict' ? current : null);
    fetcherRef.current.submit(autosaveFormData(fields, draftIdRef.current, versionRef.current),
      { method: 'POST', action: destinationRef.current });
  }

  function keepaliveSave() {
    clearTimer();
    if (!canAutosaveRef.current || stoppedRef.current || inFlightRef.current || !dirtyRef.current) return;
    const fields = latestFieldsRef.current ?? (formRef.current ? fieldsFromForm(formRef.current) : null);
    if (!fields) return;
    dirtyRef.current = false;
    void fetch(destinationRef.current, { method: 'POST',
      body: autosaveFormData(fields, draftIdRef.current, versionRef.current),
      keepalive: true, credentials: 'same-origin' }).catch(() => {});
  }

  function schedule() {
    clearTimer();
    if (!canAutosaveRef.current || stoppedRef.current) return;
    timerRef.current = setTimeout(() => { timerRef.current = null; sendRef.current(); }, AUTOSAVE_DELAY_MS);
  }

  sendRef.current = send;
  keepaliveRef.current = keepaliveSave;

  function handleInput(event: FormEvent<HTMLFormElement>) {
    latestFieldsRef.current = fieldsFromForm(event.currentTarget);
    if (!enabled || stoppedRef.current || !canAutosaveRef.current) return;
    dirtyRef.current = true;
    setStatus(null);
    setError(current => current === 'conflict' ? current : null);
    schedule();
  }

  function handleBlur(event: FocusEvent<HTMLFormElement>) {
    if (!dirtyRef.current || !canAutosaveRef.current || stoppedRef.current) return;
    const next = event.relatedTarget;
    if (next instanceof Element && event.currentTarget.contains(next) && next.closest('button')) return;
    sendRef.current();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (busy || blocked || stoppedRef.current) { event.preventDefault(); return; }
    clearTimer();
    setError(null);
    if (inFlightRef.current) {
      event.preventDefault();
      const native = event.nativeEvent as SubmitEvent;
      const submitter = native.submitter;
      const fallback = event.currentTarget.querySelector<HTMLElement>('button[type="submit"][name="intent"]');
      pendingSubmitRef.current = { submitter: submitter instanceof HTMLElement ? submitter : fallback };
      return;
    }
    dirtyRef.current = false;
    setStatus(null);
  }

  useEffect(() => {
    if (!inFlightRef.current) return;
    if (fetcher.state !== 'idle') { seenBusyRef.current = true; return; }
    if (!seenBusyRef.current) return;
    seenBusyRef.current = false;
    inFlightRef.current = false;
    const response = fetcher.data;
    let outcome: AutosaveErrorKind | null = null;
    if (response && response !== processedRef.current) {
      processedRef.current = response;
      if (response.ok) {
        versionRef.current = response.version;
        if (versionInputRef.current) versionInputRef.current.value = String(response.version);
        setStatus(dirtyRef.current ? null : 'saved');
      } else {
        outcome = response.error;
      }
    } else {
      outcome = 'unavailable';
    }
    if (outcome === 'conflict') {
      stoppedRef.current = true;
      pendingSubmitRef.current = null;
      clearTimer();
      setStatus(null);
      setError('conflict');
      return;
    }
    if (outcome) {
      setStatus(null);
      setError(outcome);
    }
    const pending = pendingSubmitRef.current;
    if (pending) {
      pendingSubmitRef.current = null;
      dirtyRef.current = false;
      clearTimer();
      setStatus(null);
      const form = formRef.current;
      if (form) {
        if (pending.submitter) form.requestSubmit(pending.submitter);
        else form.requestSubmit();
      }
      return;
    }
    if (!outcome && dirtyRef.current && canAutosaveRef.current && !stoppedRef.current) {
      clearTimer();
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') sendRef.current();
      else timerRef.current = setTimeout(() => { timerRef.current = null; sendRef.current(); }, AUTOSAVE_DELAY_MS);
    }
  }, [fetcher.state, fetcher.data]);

  useEffect(() => {
    if (busy || blocked || error === 'conflict') clearTimer();
  }, [busy, blocked, error]);

  useEffect(() => {
    if (error === 'conflict') alertRef.current?.focus();
  }, [error]);

  useEffect(() => {
    if (!enabled) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current && !inFlightRef.current) sendRef.current();
    };
    const onPageHide = () => keepaliveRef.current();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [enabled]);

  useEffect(() => () => {
    clearTimer();
    keepaliveRef.current();
  }, []);

  return { formRef, versionInputRef, alertRef, status, error, handleInput, handleBlur, handleSubmit };
}

function SetupProgress({ language, stage }: { language: SetupLanguage; stage: SetupData['stage'] }) {
  const t = setupCopy[language];
  return <ol className="policy-setup-progress" aria-label={t.progress}>
    <li aria-current={stage === 'edit' ? 'step' : undefined}>{t.stepDraft}</li>
    <li aria-current={stage === 'review' ? 'step' : undefined}>{t.stepReview}</li>
    <li>{t.stepFile}</li>
  </ol>;
}

function IdentityFields({ setup: { draftId, saved } }: { setup: SetupData }) {
  return <>
    <input type="hidden" name="draftId" value={draftId} />
    <input type="hidden" name="version" value={saved?.version ?? ''} />
  </>;
}

function AutosaveFeedback({ language, result, status, error, available, resumeHref, alertRef }: {
  language: SetupLanguage; result: SetupError | undefined; status: 'saving' | 'saved' | null;
  error: AutosaveErrorKind | null; available: boolean; resumeHref: string; alertRef: RefObject<HTMLDivElement | null>;
}) {
  const t = setupCopy[language];
  const statusText = result ? null : status === 'saving' ? t.autosaveSaving : status === 'saved' ? t.autosaved : null;
  const errorText = error === 'conflict' ? t.conflict : error === 'invalid' ? t.autosaveInvalid
    : error === 'unavailable' ? t.unavailable : null;
  return <>
    {errorText && <div className="policy-setup-status" role="alert" tabIndex={-1} ref={alertRef}>
      <p>{errorText}</p>
      {error === 'conflict' && <Link to={resumeHref}>{t.openCurrent}</Link>}
    </div>}
    {statusText && <p className="policy-setup-status" role="status" data-state={status === 'saved' ? 'saved' : 'saving'}>{statusText}</p>}
    {!available && <p className="policy-setup-autosave-note">{t.autosaveOff}</p>}
  </>;
}

function SetupResultAlert({ t, result, resumeHref, refreshHref, alertRef }: {
  t: SetupCopy; result: SetupError; resumeHref: string; refreshHref: string; alertRef: RefObject<HTMLDivElement | null>;
}) {
  return <div className="policy-setup-status" role="alert" tabIndex={-1} ref={alertRef}>
    <p>{t[result.error]}</p>
    {result.error === 'invalid' && result.issues && result.issues.length > 0 && <div className="policy-setup-error-summary">
      <p>{t.errorSummary}</p>
      <ul>{result.issues.map(issue => <li key={issue}>
        <a href={`#${issueTargets[issue]}`} onClick={event => { event.preventDefault(); focusField(issueTargets[issue]); }}>{issueLabel(t, issue)}</a>
      </li>)}</ul>
    </div>}
    {result.error === 'conflict' && <Link to={resumeHref}>{t.openCurrent}</Link>}
    {result.error === 'availabilityChanged' && <Link to={refreshHref} reloadDocument>{t.refreshReview}</Link>}
  </div>;
}

function explicitActionData(actionData: SetupActionData): SetupError | undefined {
  if (!actionData || 'ok' in actionData) return undefined;
  return actionData as SetupError;
}

function setupActionConflict(result: SetupError | undefined) {
  return result?.error === 'conflict';
}

function setupBlocked(result: SetupError | undefined, error: AutosaveErrorKind | null) {
  return setupActionConflict(result) || error === 'conflict';
}

function EditSetup({ language, setup, result, destination, busy, resumeHref }: EditProps & { resumeHref: string }) {
  const t = setupCopy[language];
  const draft = setup.saved?.draft;
  const fields = result?.fields;
  const invalid = (name: NonNullable<NonNullable<SetupError>['issues']>[number]) => result?.issues?.includes(name) || undefined;
  const actionBlocked = setupActionConflict(result);
  const autosave = useSetupAutosave({ setup, destination, enabled: setup.autosaveAvailable, busy, blocked: actionBlocked });
  const blocked = setupBlocked(result, autosave.error);
  return <Form ref={autosave.formRef} method="post" action={destination} className="policy-setup-form" aria-busy={busy || undefined}
    onInput={autosave.handleInput} onBlur={autosave.handleBlur}
    onSubmit={event => { autosave.handleSubmit(event); if (busy || blocked) event.preventDefault(); }}>
    <input type="hidden" name="draftId" value={setup.draftId} />
    <input type="hidden" name="version" ref={autosave.versionInputRef} defaultValue={setup.saved?.version ?? ''} />
    <AutosaveFeedback language={language} result={result} status={autosave.status} error={autosave.error}
      available={setup.autosaveAvailable} resumeHref={resumeHref} alertRef={autosave.alertRef} />
    <div className="policy-setup-fields">
      <div className="policy-setup-field">
        <label htmlFor="setup-title">{t.titleRequired}</label>
        <Input id="setup-title" name="title" defaultValue={fields?.title ?? draft?.title} maxLength={160} required size="touch"
          aria-invalid={invalid('title')} aria-describedby={invalid('title') ? 'setup-title-error' : undefined} />
        {invalid('title') && <p id="setup-title-error" className="policy-setup-field-error">{t.titleError}</p>}
      </div>
      <div className="policy-setup-field">
        <label htmlFor="setup-question">{t.questionRequired}</label>
        <Textarea id="setup-question" name="question" defaultValue={fields?.question ?? draft?.question} maxLength={2000} required rows={3}
          aria-invalid={invalid('question')} aria-describedby={invalid('question') ? 'setup-question-hint setup-question-error' : 'setup-question-hint'} />
        <p id="setup-question-hint">{t.questionHint}</p>
        {invalid('question') && <p id="setup-question-error" className="policy-setup-field-error">{t.questionError}</p>}
      </div>
    </div>
    <section className="policy-setup-languages" aria-labelledby="setup-watch-terms">
      <header><h2 id="setup-watch-terms">{t.terms}</h2><p className="muted">{t.termsHint}</p></header>
      {locales.map(locale => {
        const term = locale === 'en' ? 'termEn' : 'termFr';
        const exclusions = locale === 'en' ? 'exclusionsEn' : 'exclusionsFr';
        const exclusionsValue = fields?.[exclusions] ?? draft?.[exclusions].join('\n');
        return <fieldset className="policy-setup-language" key={locale}>
          <legend>{t[locale]}</legend>
          <div className="policy-setup-field">
            <label htmlFor={term}>{t.term}</label>
            <Input id={term} name={term} lang={locale} size="touch" maxLength={300} defaultValue={fields?.[term] ?? draft?.[term]}
              aria-invalid={invalid(term)} aria-describedby={invalid(term) ? `${term}-error` : undefined} />
            {invalid(term) && <p id={`${term}-error`} className="policy-setup-field-error">{t.termError}</p>}
          </div>
          <details className="policy-setup-exclusions-field" open={Boolean(exclusionsValue) || Boolean(invalid(exclusions)) || undefined}>
            <summary>{t.exclusions}</summary>
            <div className="policy-setup-field">
              <label className="sr-only" htmlFor={exclusions}>{t.exclusions}</label>
              <Textarea id={exclusions} name={exclusions} lang={locale} maxLength={1504} rows={3}
                defaultValue={exclusionsValue}
                aria-invalid={invalid(exclusions)}
                aria-describedby={invalid(exclusions) ? `${exclusions}-hint ${exclusions}-error` : `${exclusions}-hint`} />
              <p id={`${exclusions}-hint`}>{t.exclusionsHint}</p>
              {invalid(exclusions) && <p id={`${exclusions}-error`} className="policy-setup-field-error">{t.exclusionsError}</p>}
            </div>
          </details>
        </fieldset>;
      })}
    </section>
    {!blocked && <div className="policy-setup-actions">
      <Button type="submit" name="intent" value="review" size="touch" aria-disabled={busy || undefined}>{t.saveReview}</Button>
      <button type="submit" name="intent" value="save" formNoValidate aria-disabled={busy || undefined}
        data-slot="button" className={buttonVariants({ variant: 'outline', size: 'touch' })}>{t.saveDraft}</button>
      {busy && <span role="status" className="muted">{t.busy}</span>}
    </div>}
  </Form>;
}

function ReviewSetup({ language, setup, result, destination, draftHref, busy }: EditProps & { draftHref: string }) {
  const t = setupCopy[language];
  if (!setup.saved) return null;
  return <div className="policy-setup-review">
    <PolicySetupSummary draft={setup.saved.draft} language={language} state={{ stage: 'review', gazetteAvailable: setup.gazetteAvailable }} />
    <PolicySetupEvidence preview={setup.preview} workspaceId={setup.workspaceId} language={language} />
    {result?.error !== 'conflict' && result?.error !== 'availabilityChanged' && <Form method="post" action={destination} className="policy-setup-actions" aria-busy={busy || undefined}
      onSubmit={event => { if (busy) event.preventDefault(); }}>
      <IdentityFields setup={setup} />
      <input type="hidden" name="reviewedGazette" value={setup.gazetteAvailable ? '1' : '0'} />
      <Button type="submit" name="intent" value="confirm" size="touch" aria-disabled={busy || undefined}>{t.confirm}</Button>
      <Link to={draftHref}>{t.editDraft}</Link>
      {busy && <span role="status" className="muted">{t.busy}</span>}
    </Form>}
  </div>;
}

export default function WorkspacePolicySetup({ loaderData, actionData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={setupCopy[language].editTitle} language={language} />;
  const setup = loaderData;
  const t = setupCopy[language];
  const { pathname, search } = useLocation();
  const busy = useNavigation().formData?.has('intent') ?? false;
  const result = explicitActionData(actionData);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const lastStage = useRef(setup.stage);
  const reviewing = setup.stage === 'review';
  const setupHref = policySetupHref(setup.workspaceId);
  const draftHref = `${setupHref}?${createSearchParams({ lang: language === 'fr' ? language : null, draft: setup.draftId })}`;
  const resumeHref = localeHref(setupHref, language);
  const newHref = `${setupHref}?${createSearchParams({ lang: language === 'fr' ? language : null, new: '1' })}`;

  useEffect(() => {
    if (lastStage.current !== setup.stage) heading.current?.focus();
    lastStage.current = setup.stage;
  }, [setup.stage]);

  useEffect(() => {
    if (result) alert.current?.focus();
  }, [result]);

  return <section className="workspace-surface policy-setup" aria-labelledby="workspace-title">
    <header className="workspace-surface-header">
      <div>
        <Link to={localeHref(workspaceFilesHref(setup.workspaceId), language)}>{t.fileList}</Link>
        <h1 id="workspace-title" tabIndex={-1} ref={heading}>{reviewing ? t.reviewTitle : t.editTitle}</h1>
      </div>
    </header>
    <SetupProgress language={language} stage={setup.stage} />
    {result ? <SetupResultAlert t={t} result={result} resumeHref={resumeHref} refreshHref={pathname + search} alertRef={alert} />
      : !reviewing && (setup.showSaved || setup.saved) && <p className="policy-setup-status" role="status">{setup.showSaved ? t.saved : t.resume}</p>}
    {!reviewing && setup.saved && <p className="policy-setup-subtle"><Link to={newHref}>{t.startNew}</Link></p>}
    {reviewing
      ? <ReviewSetup {...{ language, setup, result, draftHref, busy }} destination={pathname + search} />
      : <EditSetup key={`${setup.draftId}:${setup.saved?.version}`} {...{ language, setup, result, busy, resumeHref }} destination={pathname + search} />}
  </section>;
}
