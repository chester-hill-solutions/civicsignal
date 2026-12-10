import { useEffect, useRef } from 'react';
import { createSearchParams } from '@chester-hill-solutions/search-params';
import { Form, Link, useLocation, useNavigation } from 'react-router';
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
import { loadPolicySetup, submitPolicySetup } from '../workspace-policy-setup.server';
import type { Route } from './+types/workspace-policy-setup';

export const loader = loadPolicySetup;
export const action = submitPolicySetup;
export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.setup')];

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  const params = new URLSearchParams(location.search);
  const t = setupCopy[languageFromParams(params)];
  return [{ title: `${params.get('step') === 'review' ? t.reviewTitle : t.editTitle} · CivicSignal` }];
}

type SetupData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;
type SetupError = Route.ComponentProps['actionData'];
type EditProps = { language: SetupLanguage; setup: SetupData; result: SetupError; destination: string; busy: boolean };
const locales = ['en', 'fr'] as const;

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

function EditSetup({ language, setup, result, destination, busy }: EditProps) {
  const t = setupCopy[language];
  const draft = setup.saved?.draft;
  const fields = result?.fields;
  const invalid = (name: NonNullable<NonNullable<SetupError>['issues']>[number]) => result?.issues?.includes(name) || undefined;
  const blocked = result?.error === 'conflict';
  return <Form method="post" action={destination} className="policy-setup-form" aria-busy={busy || undefined}
    onSubmit={event => { if (busy || blocked) event.preventDefault(); }}>
    <IdentityFields setup={setup} />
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
        return <fieldset className="policy-setup-language" key={locale}>
          <legend>{t[locale]}</legend>
          <div className="policy-setup-field">
            <label htmlFor={term}>{t.term}</label>
            <Input id={term} name={term} lang={locale} size="touch" maxLength={300} defaultValue={fields?.[term] ?? draft?.[term]}
              aria-invalid={invalid(term)} aria-describedby={invalid(term) ? `${term}-error` : undefined} />
            {invalid(term) && <p id={`${term}-error`} className="policy-setup-field-error">{t.termError}</p>}
          </div>
          <div className="policy-setup-field">
            <label htmlFor={exclusions}>{t.exclusions}</label>
            <Textarea id={exclusions} name={exclusions} lang={locale} maxLength={1504} rows={3}
              defaultValue={fields?.[exclusions] ?? draft?.[exclusions].join('\n')}
              aria-invalid={invalid(exclusions)}
              aria-describedby={invalid(exclusions) ? `${exclusions}-hint ${exclusions}-error` : `${exclusions}-hint`} />
            <p id={`${exclusions}-hint`}>{t.exclusionsHint}</p>
            {invalid(exclusions) && <p id={`${exclusions}-error`} className="policy-setup-field-error">{t.exclusionsError}</p>}
          </div>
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
    <p className="muted">{t.cost}</p>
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

export default function WorkspacePolicySetup({ loaderData, actionData: result }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={setupCopy[language].editTitle} language={language} />;
  const setup = loaderData;
  const t = setupCopy[language];
  const { pathname, search } = useLocation();
  const busy = useNavigation().formData?.has('intent') ?? false;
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
        <p className="workspace-surface-description">{reviewing ? t.reviewDescription : t.editDescription}</p>
      </div>
    </header>
    <SetupProgress language={language} stage={setup.stage} />
    {result ? <div className="policy-setup-status" role="alert" tabIndex={-1} ref={alert}>
      <p>{t[result.error]}</p>
      {result.error === 'conflict' && <Link to={resumeHref}>{t.openCurrent}</Link>}
      {result.error === 'availabilityChanged' && <Link to={pathname + search} reloadDocument>{t.refreshReview}</Link>}
    </div> : !reviewing && (setup.showSaved || setup.saved) && <p className="policy-setup-status" role="status">{setup.showSaved ? t.saved : t.resume}</p>}
    {!reviewing && setup.saved && <p className="policy-setup-status"><Link to={newHref}>{t.startNew}</Link></p>}
    {reviewing
      ? <ReviewSetup {...{ language, setup, result, draftHref, busy }} destination={pathname + search} />
      : <EditSetup key={`${setup.draftId}:${setup.saved?.version}`} {...{ language, setup, result, busy }} destination={pathname + search} />}
  </section>;
}
