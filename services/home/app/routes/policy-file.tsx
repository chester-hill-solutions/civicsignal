import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { validateFormData, validateFormDataWithFieldErrors } from '@chester-hill-solutions/validation';
import { data, Link, useFetcher, useLocation, type FetcherWithComponents, type ShouldRevalidateFunctionArgs } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, maxEvidenceProofLength, PolicyFileError, policyNoteForm } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { gazetteLiveSaveForm } from '../../../../src/web/policy-gazette';
import { createPolicyFileDismissals, createPolicyFileFlags, createPolicyFileReviewState, feedDismissalInput, feedFlagInput, type FeedDismissalReason, type FeedFlag } from '../../../../src/web/policy-file-flags.server';
import { readPolicyFileFeed } from '../../../../src/web/policy-file-feed.server';
import { workspaceRelatedResponseSchema } from '../../../../src/routes/workspace-related';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { watchFollowForm, watchUnfollowForm } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, workspaceGate } from '../middleware.server';
import { PolicyFileFeed } from '../policy-file-feed';
import { copy as feedCopy } from '../policy-file-feed-copy';
import { PolicyFileEvidence, type FollowResponse } from '../policy-file-evidence';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { savedBriefCopy } from '../saved-brief-copy';
import { policyBriefHref, policyFileHref, policyFileSettingsHref, policyGazetteHref, policySetupHref, policyWatchHref, savedBriefsHref, workspaceHref } from '../workspace-copy';
import { citationLabel, WorkspaceStatuteLookup, type CitationFields, type EvidenceSaveResponse, type LookupResponse } from '../workspace-statute-lookup';
import { workspaceApiRequest } from '../workspace-api.server';
import { statuteLookupForm, workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspaceForm, readWorkspacePolicyFile, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-file';

export const middleware: Route.MiddlewareFunction[] = [
  featureMiddleware('workspace.policy_files'),
  featureMiddleware('workspace.policy_view'),
];

const copy = {
  en: {
    metaTitle: 'Policy file', file: 'File', purposeFallback: 'No watch terms yet.',
    notes: 'Team notes', empty: 'No notes yet.', write: 'Add a note', addNoteTrigger: 'Add a note…', note: 'Note (required)', citation: 'Citation', source: 'Source URL',
    fileSettings: 'File settings', setWatchTerms: 'Set watch terms', savedSource: 'Saved source',
    sourceHint: 'To cite a source, enter both its citation and its HTTPS link.', add: 'Save note', saving: 'Saving…', saved: 'Note saved.',
    invalid: 'Can’t save this note yet. Check the highlighted field.', sourceHttps: 'Source URL must start with https://.',
    sourceRequired: 'Enter a source URL to go with this citation.', citationRequired: 'Enter a citation to go with this source URL.',
    forbidden: 'Your role can read this file.',
    unavailable: 'Couldn’t save the note. Try again.', resubmit: 'Reload the file and try again.', former: 'Former user',
    brief: 'Prepare brief', watch: 'Followed provisions', gazette: 'Canada Gazette',
    fileSections: 'File sections',
  },
  fr: {
    metaTitle: 'Dossier', file: 'Dossier', purposeFallback: 'Aucun terme de veille pour le moment.',
    notes: 'Notes de l’équipe', empty: 'Aucune note pour le moment.', write: 'Ajouter une note', addNoteTrigger: 'Ajouter une note…', note: 'Note (obligatoire)', citation: 'Référence', source: 'Adresse de la source',
    fileSettings: 'Réglages du dossier', setWatchTerms: 'Définir les termes de veille', savedSource: 'Source enregistrée',
    sourceHint: 'Pour citer une source, indiquez sa référence et son lien HTTPS.', add: 'Enregistrer la note', saving: 'Enregistrement…', saved: 'Note enregistrée.',
    invalid: 'Impossible d’enregistrer cette note pour le moment. Vérifiez le champ indiqué.', sourceHttps: 'L’adresse de la source doit commencer par https://.',
    sourceRequired: 'Indiquez une adresse de source pour cette référence.', citationRequired: 'Indiquez une référence pour cette adresse de source.',
    forbidden: 'Votre rôle permet de consulter ce dossier.',
    unavailable: 'Impossible d’enregistrer la note. Réessayez.', resubmit: 'Rechargez le dossier et réessayez.', former: 'Ancien compte',
    brief: 'Préparer une note de breffage', watch: 'Dispositions suivies', gazette: 'Gazette du Canada',
    fileSections: 'Sections du dossier',
  },
};

type Language = keyof typeof copy;
type NoteFields = { citation?: string; sourceUrl?: string };
type FlagResult = { state: 'saved' | 'cleared' | 'invalid' | 'unavailable'; flag?: FeedFlag; recordKey?: string };
type DismissResult = { state: 'saved' | 'cleared' | 'invalid' | 'unavailable'; recordKey?: string; reason?: FeedDismissalReason };
type ReviewFileResult = { state: 'reviewed'; reviewedAt: string } | { state: 'unavailable' };
type RelatedSearchResult = { state: 'ok'; data: import('../../../../src/routes/workspace-related').WorkspaceRelatedResponse }
  | { state: 'invalid' | 'unavailable' };
type RelatedSaveResult = { state: 'saved' | 'invalid' | 'unavailable' };
type GazetteSaveResult = { state: 'saved' | 'already-saved' | 'invalid' | 'unavailable' };

function noteFields(errors: Record<string, string[]>, language: Language): NoteFields {
  const fields: NoteFields = {};
  const sourceIssue = errors.sourceUrl?.[0];
  if (sourceIssue) fields.sourceUrl = sourceIssue === 'source-required' ? copy[language].sourceRequired : copy[language].sourceHttps;
  if (errors.citation?.length) fields.citation = copy[language].citationRequired;
  return fields;
}
type NoteResult = { outcome: 'saved'; operationId: string; nextOperationId: string }
  | { error: 'invalid' | 'forbidden' | 'unavailable' | 'resubmit'; fields?: NoteFields };
type NotePrefill = { key: string; fields: CitationFields };
type Actor = { userId: string; workspaceId: string; fileId: string };

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.policy_files');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(env, request, url, params);
  const lookupAvailable = record.workspace.canWritePolicy && Boolean(workspaceStatuteLookup(env, params.workspaceId));
  try {
    const actor = { ...params, userId };
    const [setup, gazette] = await Promise.all([
      createPolicySetups(database).readFileSetup(actor),
      createPolicyGazette(database).read(actor),
    ]);
    const briefReady = record.evidence.length > 0 || gazette.savedKeys.length > 0;
    const committeeRequest = workspaceApiRequest(env, params.workspaceId);
    const feed = await readPolicyFileFeed(database, actor, { committeeRequest: committeeRequest ?? undefined,
      language: languageFromParams(url.searchParams) });
    return data({ ...record, setup, lookupAvailable, briefReady, feed,
      feedEnabled: featureState(context, 'workspace.file_feed').allowed,
      readerEnabled: featureState(context, 'workspace.reader').allowed,
      flagsEnabled: featureState(context, 'workspace.flags').allowed,
      denied: null, operationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

async function runLookup(env: AppEnv, files: ReturnType<typeof createPolicyFiles>, actor: Actor, form: FormData, headers: Headers) {
  try {
    await files.requireLookupAccess(actor);
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
  const parsed = await validateFormData(statuteLookupForm, form);
  if (!parsed.success) return data<LookupResponse>({ lookup: { state: 'invalid' } }, { status: 400, headers });
  const lookup = workspaceStatuteLookup(env, actor.workspaceId);
  if (!lookup) return data<LookupResponse>({ lookup: { state: 'unavailable' } }, { status: 503, headers });
  const result = await lookup(parsed.data);
  if (result.state !== 'found') return data<LookupResponse>({ lookup: result }, { headers });
  const { provision, attribution } = result;
  const evidenceProof = await files.issueEvidenceProof(actor, {
    sourceId: provision.id, act: provision.act, section: provision.section, language: provision.language,
    citation: citationLabel(provision), sourceUrl: provision.sourceUrl, attribution, excerpt: provision.excerpt,
  });
  return data<LookupResponse>({ lookup: result, evidenceProof }, { headers });
}

async function saveEvidence(files: ReturnType<typeof createPolicyFiles>, actor: Actor, form: FormData, headers: Headers) {
  const proofs = form.getAll('proof');
  const [proof] = proofs;
  if (proofs.length !== 1 || typeof proof !== 'string' || proof.length > maxEvidenceProofLength) {
    return data<EvidenceSaveResponse>({ state: 'saveInvalid' }, { headers, status: 400 });
  }
  try {
    return data<EvidenceSaveResponse>({ state: await files.saveEvidence({ ...actor, proof }) }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError && error.code === 'invalid') {
      return data<EvidenceSaveResponse>({ state: 'saveInvalid' }, { headers, status: 400 });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<EvidenceSaveResponse>({ state: 'saveForbidden' }, { headers, status: 403 });
    }
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    return data<EvidenceSaveResponse>({ state: 'saveUnavailable' }, { headers, status: 503 });
  }
}

async function changeFollow(files: ReturnType<typeof createPolicyFiles>, actor: Actor, form: FormData, intent: 'follow' | 'unfollow', headers: Headers) {
  try {
    if (intent === 'follow') {
      const parsed = await validateFormData(watchFollowForm, form);
      if (!parsed.success) throw new PolicyFileError('invalid');
      await files.followEvidence({ ...actor, ...parsed.data });
    } else {
      const parsed = await validateFormData(watchUnfollowForm, form);
      if (!parsed.success) throw new PolicyFileError('invalid');
      await files.unfollowEvidence({ ...actor, ...parsed.data });
    }
    return data<FollowResponse>({ state: intent === 'follow' ? 'followed' : 'unfollowed' }, { headers });
  } catch (error) {
    const status = error instanceof PolicyFileError || error instanceof WorkspaceAccessError ? error.status : 503;
    return data<FollowResponse>({ state: 'followError' }, { headers, status });
  }
}

type FlagRequest = {
  context: Route.ActionArgs['context'];
  actor: { userId: string; workspaceId: string; fileId: string };
  form: FormData;
  intent: 'flag' | 'unflag';
  database: D1Database;
  headers: Headers;
};

async function submitFlag({ context, actor, form, intent, database, headers }: FlagRequest) {
  try {
    requireFeature(context, 'workspace.flags');
    const parsed = feedFlagInput.safeParse(Object.fromEntries(form));
    if (!parsed.success) return data<FlagResult>({ state: 'invalid' }, { status: 400, headers });
    const flags = createPolicyFileFlags(database);
    const active = intent === 'flag' ? await flags.set({ ...actor, ...parsed.data }) : await flags.clear({ ...actor, ...parsed.data });
    return data<FlagResult>({ state: active ? 'saved' : 'cleared', ...parsed.data }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    return data<FlagResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function searchRelated({ context, env, actor, form, headers }: {
  context: Route.ActionArgs['context']; env: AppEnv; actor: Actor; form: FormData; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const request = workspaceApiRequest(env, actor.workspaceId);
  if (!request) return data<RelatedSearchResult>({ state: 'unavailable' }, { status: 503, headers });
  const language = form.get('language') === 'fr' ? 'fr' : 'en';
  try {
    const response = await request('/api/workspace/related', {
      question: String(form.get('question') ?? ''), termEn: String(form.get('termEn') ?? ''),
      termFr: String(form.get('termFr') ?? ''), language, limit: 10,
    });
    if (response.status !== 200) { await response.body?.cancel(); return data<RelatedSearchResult>({ state: 'unavailable' }, { status: 503, headers }); }
    const parsed = workspaceRelatedResponseSchema.safeParse(await response.json());
    if (!parsed.success) return data<RelatedSearchResult>({ state: 'unavailable' }, { status: 503, headers });
    return data<RelatedSearchResult>({ state: 'ok', data: parsed.data }, { headers });
  } catch {
    return data<RelatedSearchResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function saveRelated({ context, actor, files, form, headers }: {
  context: Route.ActionArgs['context']; actor: Actor; files: ReturnType<typeof createPolicyFiles>; form: FormData; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const title = String(form.get('title') ?? '').trim().slice(0, 240);
  const language = form.get('language') === 'fr' ? 'fr' : 'en';
  const sourceUrl = String(form.get('citationUrl') ?? '').trim();
  const excerpt = String(form.get('excerpt') ?? '').trim().slice(0, 700);
  if (!title || !sourceUrl.startsWith('https://') || !excerpt) {
    return data<RelatedSaveResult>({ state: 'invalid' }, { status: 400, headers });
  }
  try {
    await files.addNote({ ...actor, operationId: crypto.randomUUID(),
      body: `${copy[language].savedSource}: ${title}\n\n${excerpt}`, citation: title, sourceUrl });
    return data<RelatedSaveResult>({ state: 'saved' }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<RelatedSaveResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' }, { status: error.status, headers });
    }
    return data<RelatedSaveResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function submitDismissal({ context, actor, form, intent, database, headers }: {
  context: Route.ActionArgs['context'];
  actor: { userId: string; workspaceId: string; fileId: string };
  form: FormData;
  intent: 'dismiss' | 'undismiss';
  database: D1Database;
  headers: Headers;
}) {
  try {
    requireFeature(context, 'workspace.flags');
    const dismissals = createPolicyFileDismissals(database);
    if (intent === 'undismiss') {
      const recordKey = String(form.get('recordKey') ?? '');
      const term = String(form.get('term') ?? '');
      if (!recordKey || !term) return data<DismissResult>({ state: 'invalid' }, { status: 400, headers });
      const cleared = await dismissals.clear({ ...actor, recordKey, term });
      return data<DismissResult>({ state: cleared ? 'cleared' : 'saved', recordKey }, { headers });
    }
    const parsed = feedDismissalInput.safeParse(Object.fromEntries(form));
    if (!parsed.success) return data<DismissResult>({ state: 'invalid' }, { status: 400, headers });
    await dismissals.set({ ...actor, ...parsed.data });
    return data<DismissResult>({ state: 'saved', recordKey: parsed.data.recordKey, reason: parsed.data.reason }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    return data<DismissResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function submitReviewFile(options: {
  context: Route.ActionArgs['context'];
  actor: { userId: string; workspaceId: string; fileId: string };
  database: D1Database;
  headers: Headers;
}) {
  try {
    requireFeature(options.context, 'workspace.file_feed');
    const reviewedAt = await createPolicyFileReviewState(options.database)
      .markReviewed(options.actor, new Date().toISOString());
    return data<ReviewFileResult>({ state: 'reviewed', reviewedAt }, { headers: options.headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    return data<ReviewFileResult>({ state: 'unavailable' }, { status: 503, headers: options.headers });
  }
}

async function submitGazetteSave(options: {
  actor: Actor; form: FormData; database: D1Database; headers: Headers;
}) {
  const parsed = await validateFormData(gazetteLiveSaveForm, options.form);
  if (!parsed.success) return data<GazetteSaveResult>({ state: 'invalid' }, { status: 400, headers: options.headers });
  try {
    const state = await createPolicyGazette(options.database).saveLiveReference(options.actor, parsed.data);
    return data<GazetteSaveResult>({ state }, { headers: options.headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<GazetteSaveResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers: options.headers });
    }
    return data<GazetteSaveResult>({ state: 'unavailable' }, { status: 503, headers: options.headers });
  }
}

async function submitFeedIntent(options: {
  context: Route.ActionArgs['context'];
  env: AppEnv;
  actor: { userId: string; workspaceId: string; fileId: string };
  files: ReturnType<typeof createPolicyFiles>;
  form: FormData;
  intent: string;
  database: D1Database;
  headers: Headers;
}) {
  if (options.intent === 'flag' || options.intent === 'unflag') {
    return submitFlag({ ...options, intent: options.intent });
  }
  if (options.intent === 'dismiss' || options.intent === 'undismiss') {
    return submitDismissal({ ...options, intent: options.intent });
  }
  if (options.intent === 'related-search') return searchRelated(options);
  if (options.intent === 'related-save') return saveRelated(options);
  if (options.intent === 'save-gazette-record') return submitGazetteSave(options);
  if (options.intent === 'review-file') return submitReviewFile(options);
  return null;
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const { user, headers, database } = await workspaceRequest(env, request, url);
  const actor = { userId: user.id, workspaceId: params.workspaceId, fileId: params.fileId };
  const files = createPolicyFiles(database, { evidenceSecret: env.APP_AUTH_SECRET });
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data<NoteResult>({ error: 'invalid' }, { status, headers });
  }
  const intent = form.get('intent');
  if (typeof intent === 'string') {
    const feedIntent = await submitFeedIntent({ context, env, actor, files, form, intent, database, headers });
    if (feedIntent) return feedIntent;
  }
  if (intent === 'lookup') return runLookup(env, files, actor, form, headers);
  if (intent === 'save-evidence') return saveEvidence(files, actor, form, headers);
  if (intent === 'follow' || intent === 'unfollow') {
    requireFeature(context, 'workspace.provision_watch');
    return changeFollow(files, actor, form, intent, headers);
  }
  try {
    const parsed = await validateFormDataWithFieldErrors(policyNoteForm, form);
    if (!parsed.success) {
      return data<NoteResult>({ error: 'invalid', fields: noteFields(parsed.errors, languageFromParams(url.searchParams)) },
        { status: 400, headers });
    }
    await files.addNote({ ...actor, ...parsed.data });
    return data<NoteResult>({ outcome: 'saved', operationId: parsed.data.operationId, nextOperationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      if (error.code === 'not-found') throw new Response(null, { status: 404, headers });
      return data<NoteResult>({ error: error.code === 'invalid' ? 'invalid' : 'resubmit' }, { status: error.status, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<NoteResult>({ error: 'forbidden' }, { status: 403, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 404) throw new Response(null, { status: 404, headers });
    return data<NoteResult>({ error: 'unavailable' }, { status: 503, headers });
  }
}

export function shouldRevalidate({ formData, currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  // A lookup changes no notes. Keep the operation ID and any unsaved note text in place.
  if (formData?.get('intent') === 'lookup' && currentUrl.href === nextUrl.href) return false;
  return defaultShouldRevalidate;
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].metaTitle} · CivicSignal` }];
}

function NoteForm({ language, operationId, destination, prefill, bodyRef, fetcher }: {
  language: Language; operationId: string; destination: string; prefill: NotePrefill | null; bodyRef: Ref<HTMLTextAreaElement>;
  fetcher: FetcherWithComponents<NoteResult>;
}) {
  const t = copy[language];
  const id = useId();
  const result = fetcher.data;
  const fields = result && 'error' in result ? result.fields : undefined;
  const citationError = fields?.citation;
  const sourceError = fields?.sourceUrl;
  return <fetcher.Form className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
    <h3 id={`${id}-heading`}>{t.write}</h3>
    <input type="hidden" name="operationId" value={operationId} />
    <div className="workspace-note-fields" key={operationId}>
      <label htmlFor={`${id}-note`}>{t.note}</label>
      <Textarea ref={bodyRef} id={`${id}-note`} name="body" required maxLength={4000} rows={4} />
      <p className="muted" id={`${id}-source-hint`}>{t.sourceHint}</p>
      <div className="workspace-note-fields" key={prefill?.key ?? operationId}>
        <label htmlFor={`${id}-citation`}>{t.citation}</label>
        <Input id={`${id}-citation`} name="citation" maxLength={240} size="touch"
          aria-invalid={Boolean(citationError) || undefined}
          aria-describedby={citationError ? `${id}-source-hint ${id}-citation-error` : `${id}-source-hint`}
          defaultValue={prefill?.fields.citation} />
        {citationError && <p id={`${id}-citation-error`} className="workspace-field-error">{citationError}</p>}
        <label htmlFor={`${id}-url`}>{t.source}</label>
        <Input id={`${id}-url`} name="sourceUrl" type="url" maxLength={1500} size="touch"
          aria-invalid={Boolean(sourceError) || undefined}
          aria-describedby={sourceError ? `${id}-source-hint ${id}-url-error` : `${id}-source-hint`}
          defaultValue={prefill?.fields.sourceUrl} />
        {sourceError && <p id={`${id}-url-error`} className="workspace-field-error">{sourceError}</p>}
      </div>
    </div>
    <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.add}</Button>
    <p role={result && 'error' in result ? 'alert' : 'status'}>{result && ('error' in result ? (result.error === 'invalid' ? t.invalid : t[result.error]) : t.saved)}</p>
  </fetcher.Form>;
}

type PolicyFileData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;

function PolicyFileHeader({ workspace, file, language, pathname, purpose, primary }: {
  workspace: PolicyFileData['workspace']; file: PolicyFileData['file']; language: 'en' | 'fr'; pathname: string;
  purpose: string; primary: ReactNode;
}) {
  const t = copy[language];
  const fileHref = policyFileHref(workspace.id, file.id);
  const settingsHref = policyFileSettingsHref(workspace.id, file.id);
  return <>
    <header className="workspace-surface-header policy-file-header">
      <div className="policy-file-header-main">
        <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
        <h1 id="policy-file-title">{file.title}</h1>
        <p className="workspace-surface-description">{purpose}</p>
      </div>
      <div className="policy-file-header-actions">
        {primary}
        {workspace.canWritePolicy && <Link to={localeHref(settingsHref, language)}
          data-slot="button" className={buttonVariants({ variant: 'outline', size: 'touch' })}
          aria-current={pathname === settingsHref ? 'page' : undefined}>{t.fileSettings}</Link>}
      </div>
    </header>
    <nav className="policy-file-tabs" aria-label={t.fileSections}>
      <Link to={localeHref(fileHref, language)} aria-current={pathname === fileHref ? 'page' : undefined}>{t.file}</Link>
      <Link to={localeHref(savedBriefsHref(workspace.id, file.id), language)}
        aria-current={pathname === savedBriefsHref(workspace.id, file.id) ? 'page' : undefined}>
        {savedBriefCopy[language].list}
      </Link>
      <Link to={localeHref(policyWatchHref(workspace.id, file.id), language)}
        aria-current={pathname === policyWatchHref(workspace.id, file.id) ? 'page' : undefined}>
        {t.watch}
      </Link>
      <Link to={localeHref(policyGazetteHref(workspace.id, file.id), language)}
        aria-current={pathname === policyGazetteHref(workspace.id, file.id) ? 'page' : undefined}>
        {t.gazette}
      </Link>
    </nav>
  </>;
}

function PolicyNotes({ language, notes, canWrite, open, onOpen, draft, bodyRef, fetcher, destination, time }: {
  language: Language; notes: PolicyFileData['notes']; canWrite: boolean; open: boolean; onOpen: () => void;
  draft: { operationId: string; prefill: NotePrefill | null }; bodyRef: Ref<HTMLTextAreaElement>;
  fetcher: FetcherWithComponents<NoteResult>; destination: string; time: Intl.DateTimeFormat;
}) {
  const t = copy[language];
  return <section className="workspace-section policy-notes-section" aria-labelledby="policy-notes-title">
    <h2 id="policy-notes-title">{t.notes}</h2>
    {canWrite && (open
      ? <NoteForm language={language} operationId={draft.operationId} destination={destination}
        prefill={draft.prefill} bodyRef={bodyRef} fetcher={fetcher} />
      : <button type="button" className="policy-note-trigger" onClick={onOpen}>{t.addNoteTrigger}</button>)}
    {!open && fetcher.data && 'outcome' in fetcher.data && <p role="status">{t.saved}</p>}
    {notes.length ? <ol className="workspace-list policy-notes">
      {notes.map(note => <li key={note.id}>
        <p><strong>{note.author ?? t.former}</strong> <time dateTime={new Date(note.createdAt).toISOString()}>{time.format(note.createdAt)}</time></p>
        <p className="policy-note-body">{note.body}</p>
        {note.sourceUrl && note.citation && <p><a href={note.sourceUrl} target="_blank" rel="noopener noreferrer">{note.citation}</a></p>}
      </li>)}
    </ol> : <p className="muted">{t.empty}</p>}
  </section>;
}

function PolicyFilePrimaryAction({ workspace, file, language, hasCriteria, briefReady, lookupAvailable, setupHref, onFind, onNote }: {
  workspace: PolicyFileData['workspace']; file: PolicyFileData['file']; language: Language; hasCriteria: boolean;
  briefReady: boolean; lookupAvailable: boolean; setupHref: string; onFind: () => void; onNote: () => void;
}) {
  // One primary action per state: set up, then brief when evidence exists,
  // then the in-page work that is still possible.
  if (!workspace.canWritePolicy) return null;
  if (!hasCriteria) return <Link to={setupHref} data-slot="button" className={buttonVariants({ size: 'touch' })}>{copy[language].setWatchTerms}</Link>;
  if (briefReady) return <Link to={localeHref(policyBriefHref(workspace.id, file.id), language)}
    data-slot="button" className={buttonVariants({ size: 'touch' })}>{copy[language].brief}</Link>;
  if (lookupAvailable) return <Button type="button" size="touch" onPress={onFind}>{feedCopy[language].findProvision}</Button>;
  return <Button type="button" size="touch" onPress={onNote}>{copy[language].write}</Button>;
}

function PolicyFileContent({ workspace, file, notes, evidence, setup, lookupAvailable, briefReady,
  feed, feedEnabled, readerEnabled, flagsEnabled, operationId }: PolicyFileData) {
  const language = useAppLanguage();
  const { pathname } = useLocation();
  const t = copy[language];
  const noteFetcher = useFetcher<NoteResult>();
  const [draft, setDraft] = useState<{ operationId: string; prefill: NotePrefill | null }>({ operationId, prefill: null });
  const [noteOpen, setNoteOpen] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const noteResult = noteFetcher.data;
  // Reset only after this draft was saved, even if another action refreshed the file.
  if (noteFetcher.state === 'idle' && noteResult && 'outcome' in noteResult && noteResult.operationId === draft.operationId) {
    setDraft({ operationId: noteResult.nextOperationId, prefill: null });
    setNoteOpen(false);
  }
  const destination = localeHref(policyFileHref(workspace.id, file.id), language);
  const setupHref = localeHref(policySetupHref(workspace.id), language);
  const settingsHref = localeHref(policyFileSettingsHref(workspace.id, file.id), language);
  const purpose = setup?.draft.question.trim() || t.purposeFallback;
  const time = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const openNote = () => { setNoteOpen(true); requestAnimationFrame(() => bodyRef.current?.focus()); };
  const openFinder = () => {
    const details = document.getElementById('evidence-finder');
    if (!(details instanceof HTMLDetailsElement)) return;
    details.open = true;
    details.scrollIntoView({ block: 'start' });
    details.querySelector<HTMLInputElement>('input')?.focus();
  };
  function cite(fields: CitationFields) {
    const key = crypto.randomUUID();
    setDraft(current => ({ ...current, prefill: { key, fields } }));
    openNote();
  }
  useEffect(() => {
    const open = () => { setNoteOpen(true); requestAnimationFrame(() => bodyRef.current?.focus()); };
    window.addEventListener('civicsignal:note-focus', open);
    return () => window.removeEventListener('civicsignal:note-focus', open);
  }, []);
  const finder = lookupAvailable ? <WorkspaceStatuteLookup language={language} destination={destination} onCite={cite}
    isSaved={(sourceId, sourceLanguage) => evidence.some(source => source.sourceId === sourceId && source.language === sourceLanguage)} /> : undefined;
  const primary = <PolicyFilePrimaryAction workspace={workspace} file={file} language={language}
    hasCriteria={feed.hasCriteria} briefReady={briefReady} lookupAvailable={lookupAvailable} setupHref={setupHref}
    onFind={openFinder} onNote={openNote} />;
  return <section className="workspace-page policy-file" aria-labelledby="policy-file-title">
    <PolicyFileHeader workspace={workspace} file={file} language={language} pathname={pathname}
      purpose={purpose} primary={primary} />
    {feedEnabled && <PolicyFileFeed feed={feed} language={language} flagsEnabled={flagsEnabled} readerEnabled={readerEnabled}
      settingsHref={settingsHref} canWrite={workspace.canWritePolicy} briefReady={briefReady}
      criteria={{ question: setup?.draft.question ?? '', termEn: setup?.draft.termEn ?? '', termFr: setup?.draft.termFr ?? '' }} />}
    <div className="policy-file-grid policy-file-band">
      <PolicyFileEvidence language={language} evidence={evidence} canFind={lookupAvailable} destination={destination}
        onCite={workspace.canWritePolicy ? cite : undefined} finder={finder} />
      <PolicyNotes language={language} notes={notes} canWrite={workspace.canWritePolicy} open={noteOpen}
        onOpen={openNote} draft={draft} bodyRef={bodyRef} fetcher={noteFetcher} destination={destination} time={time} />
    </div>
  </section>;
}

export default function PolicyFile({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} />;
  return <PolicyFileContent key={JSON.stringify([loaderData.workspace.id, loaderData.file.id])} {...loaderData} />;
}
