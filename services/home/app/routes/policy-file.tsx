import { useEffect, useId, useRef, useState, type MouseEvent, type Ref } from 'react';
import { validateFormData, validateFormDataWithFieldErrors } from '@chester-hill-solutions/validation';
import { data, Link, redirect, useFetcher, useLocation, type FetcherWithComponents, type ShouldRevalidateFunctionArgs } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, maxEvidenceProofLength, PolicyFileError, policyNoteForm } from '../../../../src/web/policy-files.server';
import { createPolicyClips } from '../../../../src/web/policy-clips.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { gazetteLiveSaveForm } from '../../../../src/web/policy-gazette';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { createPolicyFileDismissals, createPolicyFileFlags, createPolicyFileReviewState, feedDismissalInput, feedFlagInput, type FeedDismissalReason, type FeedFlag } from '../../../../src/web/policy-file-flags.server';
import { readPolicyFileFeed } from '../../../../src/web/policy-file-feed.server';
import { listAssignableMembers, readPolicyEventWorkflow } from '../../../../src/web/policy-file-workflow.server';
import type { PolicyWorkflowReadResult } from '../../../../src/web/policy-file-workflow.server';
import { feedRecordSchema, feedResponseSchema, type FeedRecord } from '../../../../src/web/policy-file-feed';
import { PolicyFileEventsError } from '../../../../src/web/policy-file-events.server';
import { createPolicyFileCriteria } from '../../../../src/web/policy-criteria.server';
import { policyCriteriaEditSchema, policyCriteriaPreviewSchema, policyCriteriaSchema, type PolicyCriteria } from '../../../../src/web/policy-criteria';
import { workspaceRelatedResponseSchema } from '../../../../src/routes/workspace-related';
import { createPolicySetups } from '../../../../src/web/policy-setup.server';
import { watchFollowForm, watchUnfollowForm } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError, type ResolvedWorkspace } from '../../../../src/web/workspace-access.server';
import { Button, buttonVariants } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { PolicyFileFeed } from '../policy-file-feed';
import type { ClipListState } from '../policy-file-clips';
import { PolicyFileCriteriaEditor, PolicyFileCriteriaSummary, type CriteriaActionResult } from '../policy-file-criteria';
import { PolicyFileHistory, policyFileEventPositionFromHash } from '../policy-file-history';
import { isPolicyWorkflowIntent, runPolicyFileWorkflowIntent } from '../policy-file-workflow-actions.server';
import { listPolicyFileHistoryPage, markPolicyFileHistoryPageRead, type PolicyFileHistoryReadResult } from '../policy-file-history.server';
import {
  parseEvidenceLanguageFilter, parseEvidenceTypeFilter, PolicyFileEvidence,
  type EvidenceLanguageFilter, type EvidenceTypeFilter, type FollowResponse,
} from '../policy-file-evidence';
import { PolicySetupSummary } from '../policy-setup-summary';
import { languageFromParams, localeHref, useAppLanguage, useLocationHash } from '../root';
import { policyBriefHref, policyFileHref, policyFileSettingsHref, policySetupHref } from '../workspace-paths';
import { citationLabel, WorkspaceStatuteLookup, type CitationFields, type EvidenceSaveResponse, type LookupResponse } from '../workspace-statute-lookup';
import { workspaceApiRequestResolved } from '../workspace-api.server';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
import { statuteLookupForm, workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspaceForm, readWorkspacePolicyFile, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-file';
import '../policy-evidence.css';

export const middleware: Route.MiddlewareFunction[] = [
  featureMiddleware('workspace.policy_files'),
  featureMiddleware('workspace.policy_view'),
];

const copy = {
  en: {
    metaTitle: 'Policy file',
    notes: 'Team notes', empty: 'No notes yet.', write: 'Add a note', addNoteTrigger: 'Add a note…', note: 'Note (required)', citation: 'Citation', source: 'Source URL',
    fileSettings: 'File settings', watchSetup: 'Watch setup', editWatchTerms: 'Edit watch terms', setWatchTerms: 'Set watch terms', noWatchSetup: 'No watch terms are set.', savedSource: 'Saved source',
    criteriaUnavailable: 'Current criteria could not be loaded. Reload this file before editing; no setup draft was created.',
    sourceHint: 'To cite a source, enter both its citation and its HTTPS link.', add: 'Save note', saving: 'Saving…', saved: 'Note saved.',
    invalid: 'Can’t save this note yet. Check the highlighted field.', sourceHttps: 'Source URL must start with https://.',
    sourceRequired: 'Enter a source URL to go with this citation.', citationRequired: 'Enter a citation to go with this source URL.',
    forbidden: 'Your role can read this file.',
    unavailable: 'Couldn’t save the note. Try again.', resubmit: 'Reload the file and try again.', former: 'Former user',
    brief: 'Prepare brief', watch: 'Followed provisions', gazette: 'Canada Gazette',
    fileSections: 'File sections', jumpTo: 'Jump to section', jumpFeed: 'Feed', jumpHistory: 'History',
    jumpEvidence: 'Evidence', jumpNotes: 'Team notes', jumpWatch: 'Watch setup', cancel: 'Cancel',
    linkedRecords: 'Linked records',
    noStructuralLinks: 'No structural link is recorded for this file.', addStructuralLink: 'Link a record',
    linkPromptHint: 'Choose a committee study, report or government response to connect directly to this file. Links are never inferred from watch terms.',
    linksUnavailable: 'Linked records are unavailable right now.',
    searchRecords: 'Find a study, report or response', searchRecordsHint: 'Search the covered committee sources by title or term.',
    search: 'Search', searching: 'Searching…', attach: 'Link to file', detach: 'Unlink',
    attached: 'Record linked.', detached: 'Record unlinked.', linkInvalid: 'Enter at least two characters.',
    linkUnavailable: 'Search is unavailable right now.', linkNotFound: 'That record is no longer available.',
    linkNoCandidates: 'No linkable records found. Try a broader term.', linkNotConnected: 'Bills can’t be linked here. Committee studies, reports and government responses can be linked.',
  },
  fr: {
    metaTitle: 'Dossier',
    notes: 'Notes de l’équipe', empty: 'Aucune note pour le moment.', write: 'Ajouter une note', addNoteTrigger: 'Ajouter une note…', note: 'Note (obligatoire)', citation: 'Référence', source: 'Adresse de la source',
    fileSettings: 'Réglages du dossier', watchSetup: 'Configuration de la veille', editWatchTerms: 'Modifier les termes de veille', setWatchTerms: 'Définir les termes de veille', noWatchSetup: 'Aucun terme de veille n’est défini.', savedSource: 'Source enregistrée',
    criteriaUnavailable: 'Impossible de charger les critères actuels. Rechargez ce dossier avant de les modifier; aucun brouillon de configuration n’a été créé.',
    sourceHint: 'Pour citer une source, indiquez sa référence et son lien HTTPS.', add: 'Enregistrer la note', saving: 'Enregistrement…', saved: 'Note enregistrée.',
    invalid: 'Impossible d’enregistrer cette note pour le moment. Vérifiez le champ indiqué.', sourceHttps: 'L’adresse de la source doit commencer par https://.',
    sourceRequired: 'Indiquez une adresse de source pour cette référence.', citationRequired: 'Indiquez une référence pour cette adresse de source.',
    forbidden: 'Votre rôle permet de consulter ce dossier.',
    unavailable: 'Impossible d’enregistrer la note. Réessayez.', resubmit: 'Rechargez le dossier et réessayez.', former: 'Ancien compte',
    brief: 'Préparer une note de breffage', watch: 'Dispositions suivies', gazette: 'Gazette du Canada',
    fileSections: 'Sections du dossier', jumpTo: 'Aller à la section', jumpFeed: 'Fil', jumpHistory: 'Historique',
    jumpEvidence: 'Preuves', jumpNotes: 'Notes de l’équipe', jumpWatch: 'Configuration de la veille', cancel: 'Annuler',
    linkedRecords: 'Documents liés',
    noStructuralLinks: 'Aucun lien structurel n’est consigné pour ce dossier.', addStructuralLink: 'Lier un document',
    linkPromptHint: 'Choisissez une étude de comité, un rapport ou une réponse du gouvernement à relier directement à ce dossier. Les liens ne sont jamais déduits des termes de veille.',
    linksUnavailable: 'Les documents liés sont indisponibles pour le moment.',
    searchRecords: 'Trouver une étude, un rapport ou une réponse', searchRecordsHint: 'Recherchez dans les sources de comité couvertes par titre ou par terme.',
    search: 'Rechercher', searching: 'Recherche…', attach: 'Lier au dossier', detach: 'Délier',
    attached: 'Document lié.', detached: 'Document délié.', linkInvalid: 'Saisissez au moins deux caractères.',
    linkUnavailable: 'La recherche est indisponible pour le moment.', linkNotFound: 'Ce document n’est plus disponible.',
    linkNoCandidates: 'Aucun document liable trouvé. Essayez un terme plus large.', linkNotConnected: 'Les projets de loi ne peuvent pas être liés ici. Les études, rapports et réponses de comité peuvent être liés.',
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
type ShareResult = { state: 'created'; path: string; expiresAt: number } | { state: 'revoked' }
  | { state: 'invalid' | 'unavailable' };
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

function submittedCriteria(form: FormData) {
  const value = (name: string) => {
    const entry = form.get(name);
    return typeof entry === 'string' ? entry : '';
  };
  const parsed = policyCriteriaSchema.safeParse({
    question: value('question'), termEn: value('termEn'), termFr: value('termFr'),
    exclusionsEn: value('exclusionsEn').split(/\r?\n/u).map(line => line.trim()).filter(Boolean),
    exclusionsFr: value('exclusionsFr').split(/\r?\n/u).map(line => line.trim()).filter(Boolean),
  });
  return parsed;
}

function criteriaFieldIssues(error: { issues: readonly { path: readonly PropertyKey[] }[] }) {
  return [...new Set(error.issues.map(issue => String(issue.path[0] ?? 'criteria')))];
}

async function submitCriteriaIntent(options: {
  context: Route.ActionArgs['context']; actor: Actor; form: FormData; intent: 'criteria-preview' | 'criteria-save';
  database: D1Database; headers: Headers;
}) {
  const { context, actor, form, intent, database, headers } = options;
  try {
    requireFeature(context, 'workspace.policy_files');
    requireFeature(context, 'workspace.policy_view');
    const criteria = submittedCriteria(form);
    if (!criteria.success) {
      return data<CriteriaActionResult>({ state: 'invalid', fields: criteriaFieldIssues(criteria.error) }, { status: 400, headers });
    }
    const service = createPolicyFileCriteria(database);
    if (intent === 'criteria-preview') {
      const parsed = policyCriteriaPreviewSchema.safeParse({ fileId: actor.fileId, criteria: criteria.data, windowDays: 30 });
      if (!parsed.success) {
        return data<CriteriaActionResult>({ state: 'invalid', fields: criteriaFieldIssues(parsed.error) }, { status: 400, headers });
      }
      const preview = await service.preview({ ...actor, ...parsed.data });
      return data<CriteriaActionResult>({ state: 'previewed', preview }, { headers });
    }

    const edit = policyCriteriaEditSchema.safeParse({
      fileId: actor.fileId,
      expectedRevisionId: form.get('expectedRevisionId'),
      expectedVersion: Number(form.get('expectedVersion')),
      operationId: form.get('operationId'),
      reason: form.get('reason'),
      criteria: criteria.data,
    });
    if (!edit.success) {
      return data<CriteriaActionResult>({ state: 'invalid', fields: criteriaFieldIssues(edit.error) }, { status: 400, headers });
    }
    if (form.get('futureOnlyAcknowledged') !== 'yes') {
      return data<CriteriaActionResult>({ state: 'ack-required' }, { status: 400, headers });
    }
    const saved = await service.save({ ...actor, ...edit.data });
    return data<CriteriaActionResult>({ state: 'saved', ...saved, nextOperationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      if (error.status === 404) return data<CriteriaActionResult>({ state: 'not-found' }, { status: 404, headers });
      if (error.status === 409) return data<CriteriaActionResult>({ state: 'stale' }, { status: 409, headers });
      if (error.status === 400) return data<CriteriaActionResult>({ state: 'invalid' }, { status: 400, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 404) return data<CriteriaActionResult>({ state: 'not-found' }, { status: 404, headers });
      if (error.status === 403) return data<CriteriaActionResult>({ state: 'forbidden' }, { status: 403, headers });
    }
    return data<CriteriaActionResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.policy_files');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const resolved = resolvedWorkspace(gate);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(
    { database: gate.database, userId: gate.userId, headers: gate.headers }, params, resolved);
  const lookupAvailable = record.workspace.canWritePolicy && Boolean(await workspaceStatuteLookup(env, params.workspaceId));
  const criteriaEditMode = record.workspace.canWritePolicy && url.searchParams.get('criteria') === 'edit';
  try {
    const actor = { ...params, userId };
    const files = createPolicyFiles(database);
    const policyGazette = createPolicyGazette(database);
    // The clip list is secondary: it streams beside the awaited file reads, and a
    // failed read resolves to unavailable rather than pretending the list is empty.
    const clipsEnabled = featureState(context, 'workspace.parlvu').allowed && env.PARLVU_PREVIEW === 'on';
    const clipReader = clipsEnabled ? createPolicyClips(database) : null;
    const clips = clipReader
      ? clipReader.listClips({ userId, workspaceId: params.workspaceId }, { fileId: params.fileId }, resolved)
        .then((result): ClipListState => ({ state: 'ok', clips: result.clips }))
        .catch((): ClipListState => ({ state: 'unavailable' }))
      : null;
    // The count is cheap and awaited so the brief action knows a clip alone is a source;
    // the clip list itself stays streamed above.
    const [setup, gazette, typedEvidence, typedGazette, history, fileCriteria, clipCount] = await Promise.all([
      createPolicySetups(database).readFileSetup(actor, resolved),
      policyGazette.read(actor, resolved),
      files.typedEvidence(actor),
      policyGazette.typedReferences(actor),
      listPolicyFileHistoryPage(database, actor, url.searchParams),
      record.workspace.canWritePolicy
        ? (async () => {
          await createPolicyFiles(database).requireLookupAccess(actor);
          return createPolicyFileCriteria(database).read(actor);
        })().catch(() => null)
        : Promise.resolve(null),
      clipReader
        ? clipReader.countClips({ userId, workspaceId: params.workspaceId }, { fileId: params.fileId }, resolved).catch(() => 0)
        : 0,
    ]);
    const [eventWorkflow, assignableMembers] = await readFileWorkflow(database,
      { workspaceId: params.workspaceId, userId }, {
        fileId: params.fileId, canWrite: record.workspace.canWritePolicy, resolved, historyPage: history.page,
      });
    const canBrief = featureState(context, 'workspace.brief').allowed;
    const briefReady = record.workspace.canWritePolicy && canBrief;
    const canCiteToBrief = record.workspace.canWritePolicy && canBrief
      && featureState(context, 'workspace.file_feed').allowed
      && featureState(context, 'workspace.policy_files').allowed
      && featureState(context, 'workspace.policy_view').allowed;
    const checksAvailable = Boolean(await workspaceGazetteRequest(env, gate));
    const feedEnabled = !criteriaEditMode && featureState(context, 'workspace.file_feed').allowed;
    const committeeRequest = feedEnabled
      ? await workspaceApiRequestResolved(env, params.workspaceId) : null;
    const feedCriteria = fileCriteria?.revision.criteria ?? setup?.draft;
    const feed = await readPolicyFileFeed(database, actor, { committeeRequest: committeeRequest ?? undefined,
      language: languageFromParams(url.searchParams), evidenceSecret: env.APP_AUTH_SECRET, criteria: feedCriteria ?? undefined, resolved });
    return data({ ...record, typedSources: [...typedEvidence, ...typedGazette], setup, lanes: gazette.watches,
      lookupAvailable, briefReady, canBrief, canCiteToBrief, checksAvailable, feed, clips,
      fileCriteria, criteriaEditMode, criteriaOperationId: crypto.randomUUID(),
      historyPage: history.page, historyCursor: history.cursor, historyState: history.state,
      eventWorkflow, assignableMembers,
      feedEnabled,
      readerEnabled: featureState(context, 'workspace.reader').allowed,
      flagsEnabled: featureState(context, 'workspace.flags').allowed,
      denied: null, operationId: crypto.randomUUID() }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) throw new Response(null, { status: error.status, headers });
    if (error instanceof PolicyFileEventsError) throw new Response(null, { status: error.status, headers });
    return workspaceReadError(error, headers);
  }
}

async function readFileWorkflow(database: D1Database, actor: { workspaceId: string; userId: string }, options: {
  fileId: string; canWrite: boolean; resolved: ResolvedWorkspace;
  historyPage: { events: readonly { eventId: string; position: number }[] } | null;
}) {
  const refs = (options.historyPage?.events ?? []).map(event => ({
    fileId: options.fileId, eventId: event.eventId, position: event.position,
  }));
  const [eventWorkflow, assignableMembers] = await Promise.all([
    readPolicyEventWorkflow(database, actor, refs)
      .catch((): PolicyWorkflowReadResult => ({ available: false, states: {} })),
    options.canWrite
      ? listAssignableMembers(database, { ...actor, fileId: options.fileId }, options.resolved).catch(() => [])
      : Promise.resolve([]),
  ]);
  return [eventWorkflow, assignableMembers] as const;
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
  const lookup = await workspaceStatuteLookup(env, actor.workspaceId);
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

async function saveEvidence(context: Route.ActionArgs['context'], files: ReturnType<typeof createPolicyFiles>,
  actor: Actor, form: FormData, headers: Headers) {
  requireFeature(context, 'workspace.file_feed');
  const proofs = form.getAll('proof');
  const [proof] = proofs;
  const excerptChoices = form.getAll('excerptChoice');
  const [excerptChoice] = excerptChoices;
  if (proofs.length !== 1 || typeof proof !== 'string' || !proof || proof.length > maxEvidenceProofLength
    || excerptChoices.length > 1 || (excerptChoice !== undefined && excerptChoice !== 'include' && excerptChoice !== 'omit')) {
    return data<EvidenceSaveResponse>({ state: 'saveInvalid' }, { headers, status: 400 });
  }
  try {
    const selectedProof = excerptChoice === 'omit' ? await files.selectEvidenceExcerpt(actor, proof, null) : proof;
    if (!selectedProof) return data<EvidenceSaveResponse>({ state: 'saveInvalid' }, { headers, status: 400 });
    return data<EvidenceSaveResponse>({ state: await files.saveEvidence({ ...actor, proof: selectedProof }) }, { headers });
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

type SourceEvidenceSaveResult = { state: 'saved' | 'already-saved' | 'invalid' | 'forbidden' | 'unavailable' };

async function saveSourceEvidence(context: Route.ActionArgs['context'], files: ReturnType<typeof createPolicyFiles>,
  actor: Actor, form: FormData, headers: Headers) {
  requireFeature(context, 'workspace.file_feed');
  const proofs = form.getAll('proof');
  const [proof] = proofs;
  if (proofs.length !== 1 || typeof proof !== 'string' || !proof || proof.length > maxEvidenceProofLength) {
    return data<SourceEvidenceSaveResult>({ state: 'invalid' }, { status: 400, headers });
  }
  try {
    return data<SourceEvidenceSaveResult>({ state: await files.saveSourceEvidence({ ...actor, proof }) }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      if (error.code === 'not-found') throw new Response(null, { status: 404, headers });
      return data<SourceEvidenceSaveResult>({ state: 'invalid' }, { status: error.status, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 404) throw new Response(null, { status: 404, headers });
      if (error.status === 403) return data<SourceEvidenceSaveResult>({ state: 'forbidden' }, { status: 403, headers });
    }
    console.error('[DEBUG-M15-SOURCE-SAVE]', error);
    return data<SourceEvidenceSaveResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function addSourceToBrief(context: Route.ActionArgs['context'], files: ReturnType<typeof createPolicyFiles>,
  actor: Actor, form: FormData, database: D1Database, url: URL, headers: Headers) {
  requireFeature(context, 'workspace.file_feed');
  requireFeature(context, 'workspace.brief');
  const proofs = form.getAll('proof');
  const sourceKeys = form.getAll('sourceKey');
  const [proof] = proofs;
  const [submittedSourceKey] = sourceKeys;
  if (proofs.length > 1 || sourceKeys.length > 1) {
    return data({ state: 'invalid' as const }, { status: 400, headers });
  }

  try {
    let sourceKey: string;
    if (proofs.length === 1) {
      if (typeof proof !== 'string' || !proof || proof.length > maxEvidenceProofLength) {
        return data({ state: 'invalid' as const }, { status: 400, headers });
      }
      // The signed proof is authoritative. Any accompanying client key or metadata is ignored.
      sourceKey = (await files.addEvidenceToBrief({ ...actor, proof })).sourceKey;
    } else {
      if (typeof submittedSourceKey !== 'string' || !submittedSourceKey || submittedSourceKey.length > 4096) {
        return data({ state: 'invalid' as const }, { status: 400, headers });
      }
      try {
        sourceKey = await createSavedPolicyBriefs(database).resolveAddToBrief(actor, submittedSourceKey);
      } catch (error) {
        // A well-formed key that does not resolve to a saved source is invalid client input.
        if (error instanceof PolicyFileError && error.code === 'already-submitted') {
          return data({ state: 'invalid' as const }, { status: 400, headers });
        }
        throw error;
      }
    }
    const destination = new URL(localeHref(policyBriefHref(actor.workspaceId, actor.fileId), languageFromParams(url.searchParams)), url);
    destination.searchParams.set('add', sourceKey);
    return redirect(`${destination.pathname}${destination.search}`);
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) {
      return data({ state: error.code === 'invalid' ? 'invalid' as const : 'unavailable' as const },
        { status: error.status, headers });
    }
    if (error instanceof WorkspaceAccessError) {
      if (error.status === 404) throw new Response(null, { status: 404, headers });
      if (error.status === 403) return data({ state: 'forbidden' as const }, { status: 403, headers });
    }
    console.error('[DEBUG-M15-ADD]', error);
    return data({ state: 'unavailable' as const }, { status: 503, headers });
  }
}

type ClipCiteResult = { state: 'saved' | 'already-saved' | 'saveInvalid' | 'saveForbidden' | 'saveUnavailable' };

/**
 * Cite a clip into the file's saved sources. The plain `cite-clip` intent
 * returns the outcome for the clip list; `cite-clip-to-brief` adds the same
 * citation, resolves its canonical saved-source key and redirects to the brief
 * with exactly that source selected. Both intents share the server citation,
 * language choice and idempotent insert.
 */
async function citeClip({ context, env, files, actor, form, headers, database, url, toBrief }: {
  context: Route.ActionArgs['context']; env: AppEnv; files: ReturnType<typeof createPolicyFiles>;
  actor: Actor; form: FormData; headers: Headers; database: D1Database; url: URL; toBrief: boolean;
}) {
  if (!(featureState(context, 'workspace.parlvu').allowed && env.PARLVU_PREVIEW === 'on')) {
    throw new Response(null, { status: 404, headers });
  }
  const clipId = form.get('clipId');
  const language = form.get('language');
  if (typeof clipId !== 'string' || !clipId || (language !== 'en' && language !== 'fr')) {
    return data<ClipCiteResult>({ state: 'saveInvalid' }, { status: 400, headers });
  }
  if (toBrief) {
    // Preserve the policy-file route gates and add the same brief requirements as add-source-to-brief.
    requireFeature(context, 'workspace.policy_files');
    requireFeature(context, 'workspace.policy_view');
    requireFeature(context, 'workspace.file_feed');
    requireFeature(context, 'workspace.brief');
  }
  try {
    if (toBrief) {
      const { sourceKey } = await files.citeClipForBrief(actor, clipId, language);
      const canonical = await createSavedPolicyBriefs(database).resolveAddToBrief(actor, sourceKey);
      const destination = new URL(localeHref(policyBriefHref(actor.workspaceId, actor.fileId),
        languageFromParams(url.searchParams)), url);
      destination.searchParams.set('add', canonical);
      return redirect(`${destination.pathname}${destination.search}`, { status: 303, headers });
    }
    const state = await files.saveClipCitation(actor, clipId, language);
    return data<ClipCiteResult>({ state }, { headers });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileError) return data<ClipCiteResult>({ state: 'saveInvalid' }, { status: 400, headers });
    if (error instanceof WorkspaceAccessError) {
      return error.status === 403
        ? data<ClipCiteResult>({ state: 'saveForbidden' }, { status: 403, headers })
        : data<ClipCiteResult>({ state: 'saveInvalid' }, { status: 400, headers });
    }
    return data<ClipCiteResult>({ state: 'saveUnavailable' }, { status: 503, headers });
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
  const request = await workspaceApiRequestResolved(env, actor.workspaceId);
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
    const results = parsed.data.results.filter(result => result.source !== 'bill');
    return data<RelatedSearchResult>({ state: 'ok', data: { ...parsed.data, results } }, { headers });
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

async function submitHistoryPageRead(options: {
  context: Route.ActionArgs['context'];
  actor: Actor;
  form: FormData;
  database: D1Database;
  headers: Headers;
  url: URL;
}) {
  try {
    requireFeature(options.context, 'workspace.policy_files');
    requireFeature(options.context, 'workspace.policy_view');
    const result = await markPolicyFileHistoryPageRead(options.database, options.actor, options.url, options.form);
    const status = result.state === 'invalid' ? 400 : result.state === 'stale' ? 409
      : result.state === 'unavailable' ? 503 : 200;
    return data<PolicyFileHistoryReadResult>(result, { headers: options.headers, status });
  } catch (error) {
    if (error instanceof Response) throw error;
    if (error instanceof PolicyFileEventsError) {
      if (error.status === 404) throw new Response(null, { status: 404, headers: options.headers });
      return data<PolicyFileHistoryReadResult>({ state: error.status === 409 ? 'stale' : 'invalid' },
        { status: error.status, headers: options.headers });
    }
    return data<PolicyFileHistoryReadResult>({ state: 'unavailable' }, { status: 503, headers: options.headers });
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
  url: URL;
  resolved: ResolvedWorkspace;
}) {
  if (isPolicyWorkflowIntent(options.intent)) {
    return runPolicyFileWorkflowIntent({
      intent: options.intent, form: options.form, actor: options.actor, database: options.database,
      headers: options.headers, resolved: options.resolved, routeFileId: options.actor.fileId,
    });
  }
  if (options.intent === 'mark-history-page-read') return submitHistoryPageRead(options);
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

async function submitFileIntent(options: {
  context: Route.ActionArgs['context'];
  env: AppEnv;
  actor: Actor;
  files: ReturnType<typeof createPolicyFiles>;
  form: FormData;
  intent: string;
  headers: Headers;
  database: D1Database;
  url: URL;
}) {
  if (options.intent === 'lookup') return runLookup(options.env, options.files, options.actor, options.form, options.headers);
  if (options.intent === 'save-evidence') return saveEvidence(options.context, options.files, options.actor, options.form, options.headers);
  if (options.intent === 'cite-clip') return citeClip({ ...options, toBrief: false });
  if (options.intent === 'cite-clip-to-brief') return citeClip({ ...options, toBrief: true });
  if (options.intent === 'follow' || options.intent === 'unfollow') {
    requireFeature(options.context, 'workspace.provision_watch');
    return changeFollow(options.files, options.actor, options.form, options.intent, options.headers);
  }
  return null;
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { headers, database } = gate;
  const actor = { userId: gate.userId, workspaceId: params.workspaceId, fileId: params.fileId };
  const files = createPolicyFiles(database, { evidenceSecret: env.APP_AUTH_SECRET });
  let form: FormData;
  try { form = await readWorkspaceForm(request); }
  catch (error) {
    const status = error instanceof RequestInputError ? error.status : 400;
    return data<NoteResult>({ error: 'invalid' }, { status, headers });
  }
  const intent = form.get('intent');
  if (typeof intent === 'string') {
    if (intent === 'criteria-preview' || intent === 'criteria-save') {
      return submitCriteriaIntent({ context, actor, form, intent, database, headers });
    }
    if (intent === 'save-source-evidence') return saveSourceEvidence(context, files, actor, form, headers);
    if (intent === 'add-source-to-brief') return addSourceToBrief(context, files, actor, form, database, url, headers);
    const feedIntent = await submitFeedIntent({ context, env, actor, files, form, intent, database, headers, url,
      resolved: resolvedWorkspace(gate) });
    if (feedIntent) return feedIntent;
  }
  if (typeof intent === 'string') {
    const fileIntent = await submitFileIntent({ context, env, actor, files, form, intent, headers, database, url });
    if (fileIntent) return fileIntent;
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
  if ((formData?.get('intent') === 'criteria-preview' || formData?.get('intent') === 'criteria-save')
    && currentUrl.href === nextUrl.href) return false;
  return defaultShouldRevalidate;
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].metaTitle} · CivicSignal` }];
}

function jumpToSection(event: MouseEvent<HTMLAnchorElement>, id: string) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = document.getElementById(id);
  if (!target) return;
  event.preventDefault();
  target.scrollIntoView({ block: 'start' });
  const heading = target.querySelector<HTMLElement>('h2, h3');
  const focusTarget = heading ?? target;
  focusTarget.tabIndex = -1;
  focusTarget.focus({ preventScroll: true });
}

function NoteForm({ language, operationId, destination, prefill, bodyRef, fetcher, onCancel }: {
  language: Language; operationId: string; destination: string; prefill: NotePrefill | null; bodyRef: Ref<HTMLTextAreaElement>;
  fetcher: FetcherWithComponents<NoteResult>; onCancel: () => void;
}) {
  const t = copy[language];
  const id = useId();
  const result = fetcher.data;
  const fields = result && 'error' in result ? result.fields : undefined;
  const citationError = fields?.citation;
  const sourceError = fields?.sourceUrl;
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const data = fetcher.data;
    if (!data || !('error' in data) || data.error !== 'invalid' || !data.fields) return;
    const field = data.fields.citation ? 'citation' : data.fields.sourceUrl ? 'sourceUrl' : null;
    if (!field) return;
    const frame = requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus());
    return () => cancelAnimationFrame(frame);
  }, [fetcher.data]);
  return <fetcher.Form ref={formRef} className="workspace-form" method="post" action={destination} aria-labelledby={`${id}-heading`}>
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
    <div className="workspace-note-actions">
      <Button type="submit" size="touch" pending={fetcher.state !== 'idle'} pendingLabel={t.saving}>{t.add}</Button>
      <Button type="button" variant="outline" size="touch" isDisabled={fetcher.state !== 'idle'} onPress={onCancel}>{t.cancel}</Button>
    </div>
    {result && <p role={'error' in result ? 'alert' : 'status'}>{'error' in result ? (result.error === 'invalid' ? t.invalid : t[result.error]) : t.saved}</p>}
  </fetcher.Form>;
}

type PolicyFileData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;

function PolicyNotes({ language, notes, canWrite, open, onOpen, onCancel, draft, bodyRef, triggerRef, fetcher, destination, time }: {
  language: Language; notes: PolicyFileData['notes']; canWrite: boolean; open: boolean; onOpen: () => void; onCancel: () => void;
  draft: { operationId: string; prefill: NotePrefill | null }; bodyRef: Ref<HTMLTextAreaElement>;
  triggerRef: Ref<HTMLButtonElement>; fetcher: FetcherWithComponents<NoteResult>; destination: string; time: Intl.DateTimeFormat;
}) {
  const t = copy[language];
  return <section id="policy-file-notes" className="workspace-section policy-notes-section" aria-labelledby="policy-notes-title">
    <h2 id="policy-notes-title">{t.notes}</h2>
    {canWrite && (open
      ? <NoteForm language={language} operationId={draft.operationId} destination={destination}
        prefill={draft.prefill} bodyRef={bodyRef} fetcher={fetcher} onCancel={onCancel} />
      : <button ref={triggerRef} type="button" className="policy-note-trigger" onClick={onOpen}>{t.addNoteTrigger}</button>)}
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

function PolicyFileContent({ workspace, file, notes, typedSources, setup, fileCriteria, criteriaEditMode, criteriaOperationId,
  lanes, lookupAvailable, briefReady, canBrief, canCiteToBrief, checksAvailable,
  feed, historyPage, historyCursor, historyState, feedEnabled, readerEnabled, flagsEnabled, operationId, clips,
  eventWorkflow, assignableMembers }: PolicyFileData) {
  const language = useAppLanguage();
  const { pathname, search } = useLocation();
  const focusEventPosition = policyFileEventPositionFromHash(useLocationHash());
  const t = copy[language];
  const noteFetcher = useFetcher<NoteResult>();
  const [draft, setDraft] = useState<{ operationId: string; prefill: NotePrefill | null }>({ operationId, prefill: null });
  const [noteOpen, setNoteOpen] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const noteTriggerRef = useRef<HTMLButtonElement>(null);
  const noteWasOpen = useRef(false);
  const noteResult = noteFetcher.data;
  // Reset only after this draft was saved, even if another action refreshed the file.
  if (noteFetcher.state === 'idle' && noteResult && 'outcome' in noteResult && noteResult.operationId === draft.operationId) {
    setDraft({ operationId: noteResult.nextOperationId, prefill: null });
    setNoteOpen(false);
  }
  const destination = localeHref(policyFileHref(workspace.id, file.id), language);
  const settingsHref = localeHref(policyFileSettingsHref(workspace.id, file.id), language);
  const setupHref = localeHref(policySetupHref(workspace.id), language);
  const feedCriteria = fileCriteria?.revision.criteria ?? setup?.draft;
  const evidenceSearch = new URLSearchParams(search);
  const initialEvidenceType = parseEvidenceTypeFilter(evidenceSearch.get('evidenceType'));
  const initialEvidenceLanguage = parseEvidenceLanguageFilter(evidenceSearch.get('evidenceLang'));
  function changeEvidenceFilters(type: EvidenceTypeFilter, evidenceLanguage: EvidenceLanguageFilter) {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (type === 'all') params.delete('evidenceType'); else params.set('evidenceType', type);
    if (evidenceLanguage === 'all') params.delete('evidenceLang'); else params.set('evidenceLang', evidenceLanguage);
    const query = params.toString();
    window.history.replaceState(window.history.state, '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
  }
  const criteriaParams = new URLSearchParams(search);
  criteriaParams.set('criteria', 'edit');
  const criteriaEditHref = `${pathname}?${criteriaParams.toString()}`;
  const time = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const openNote = () => { setNoteOpen(true); requestAnimationFrame(() => bodyRef.current?.focus()); };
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
  useEffect(() => {
    if (noteWasOpen.current && !noteOpen) {
      noteWasOpen.current = false;
      const frame = requestAnimationFrame(() => noteTriggerRef.current?.focus({ preventScroll: true }));
      return () => cancelAnimationFrame(frame);
    }
    noteWasOpen.current = noteOpen;
  }, [noteOpen]);
  const finder = lookupAvailable ? <WorkspaceStatuteLookup language={language} destination={destination} onCite={cite}
    isSaved={(sourceId, sourceLanguage) => typedSources.some(source => source.source === 'statute'
      && source.sourceId === sourceId && source.language === sourceLanguage)} /> : undefined;
  return <>
    {criteriaEditMode && workspace.canWritePolicy && fileCriteria && <PolicyFileCriteriaEditor record={fileCriteria} fileId={file.id}
      fileTitle={file.title} language={language} operationId={criteriaOperationId} action={`${pathname}${search}`} />}
    {criteriaEditMode && workspace.canWritePolicy && !fileCriteria && <section className="workspace-section" role="alert">
      <p>{t.criteriaUnavailable}</p>
      <Link reloadDocument to={`${pathname}${search}`}>{t.resubmit}</Link>
    </section>}
    {!criteriaEditMode && <nav className="policy-file-jump" aria-label={t.jumpTo}>
      {feedEnabled && <a href="#policy-file-feed" onClick={event => jumpToSection(event, 'policy-file-feed')}>{t.jumpFeed}</a>}
      <a href="#policy-file-history" onClick={event => jumpToSection(event, 'policy-file-history')}>{t.jumpHistory}</a>
      <a href="#policy-file-evidence" onClick={event => jumpToSection(event, 'policy-file-evidence')}>{t.jumpEvidence}</a>
      <a href="#policy-file-notes" onClick={event => jumpToSection(event, 'policy-file-notes')}>{t.jumpNotes}</a>
      {workspace.canWritePolicy && <a href="#policy-file-watch-setup" onClick={event => jumpToSection(event, 'policy-file-watch-setup')}>{t.jumpWatch}</a>}
    </nav>}
    {!criteriaEditMode && feedEnabled && <PolicyFileFeed feed={feed} language={language} flagsEnabled={flagsEnabled} readerEnabled={readerEnabled}
      settingsHref={settingsHref} canWrite={workspace.canWritePolicy} canBrief={canBrief} briefReady={briefReady}
      criteria={{ question: feedCriteria?.question ?? '', termEn: feedCriteria?.termEn ?? '', termFr: feedCriteria?.termFr ?? '' }} />}
    <PolicyFileHistory key={`${historyState}:${historyPage?.snapshot.highWater ?? 'unavailable'}:${historyCursor?.afterPosition ?? 'start'}`}
      page={historyPage} cursor={historyCursor} state={historyState} language={language} focusEventPosition={focusEventPosition}
      eventWorkflow={eventWorkflow} canWrite={workspace.canWritePolicy} assignableMembers={assignableMembers} />
    {!criteriaEditMode && <>
      <div className="policy-file-grid policy-file-band">
        <PolicyFileEvidence language={language} evidence={typedSources} canFind={lookupAvailable} destination={destination}
          onCite={workspace.canWritePolicy ? cite : undefined} finder={finder}
          clips={clips} canWriteClips={workspace.canWritePolicy} canCiteClipsToBrief={canCiteToBrief}
          initialTypeFilter={initialEvidenceType} initialLanguageFilter={initialEvidenceLanguage}
          onFilterChange={changeEvidenceFilters} />
        <PolicyNotes language={language} notes={notes} canWrite={workspace.canWritePolicy} open={noteOpen}
          onOpen={openNote} onCancel={() => setNoteOpen(false)} draft={draft} bodyRef={bodyRef} triggerRef={noteTriggerRef}
          fetcher={noteFetcher} destination={destination} time={time} />
      </div>
      {workspace.canWritePolicy && <section id="policy-file-watch-setup" className="workspace-section" aria-labelledby="policy-file-watch-setup-title">
        <h2 id="policy-file-watch-setup-title">{t.watchSetup}</h2>
        {fileCriteria ? <PolicyFileCriteriaSummary record={fileCriteria} fileId={file.id} language={language} />
          : setup ? <PolicySetupSummary draft={setup.draft} language={language}
            state={{ stage: 'confirmed', createdLocales: setup.confirmation.createdLocales, lanes, checksAvailable }} />
          : <p className="muted">{t.noWatchSetup}</p>}
        <Link className={buttonVariants({ variant: 'outline', size: 'touch' })} to={fileCriteria || setup ? criteriaEditHref : setupHref}>
          {fileCriteria || setup ? t.editWatchTerms : t.setWatchTerms}
        </Link>
      </section>}
    </>}
  </>;
}

export default function PolicyFile({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} level="h2" />;
  return <PolicyFileContent key={JSON.stringify([loaderData.workspace.id, loaderData.file.id])} {...loaderData} />;
}
