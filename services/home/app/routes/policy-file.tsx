import { useEffect, useId, useRef, useState, type Ref } from 'react';
import { validateFormData, validateFormDataWithFieldErrors } from '@chester-hill-solutions/validation';
import { data, Link, redirect, useFetcher, useLocation, type FetcherWithComponents, type ShouldRevalidateFunctionArgs } from 'react-router';
import { RequestInputError } from '../../../../src/http';
import { createPolicyFiles, maxEvidenceProofLength, PolicyFileError, policyNoteForm } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { createPolicyFileDismissals, createPolicyFileFlags, createPolicyFileReviewState, feedDismissalInput, feedFlagInput, type FeedDismissalReason, type FeedFlag } from '../../../../src/web/policy-file-flags.server';
import { createPolicyFileStructuralLinks } from '../../../../src/web/policy-file-links.server';
import { createPolicyFileShares } from '../../../../src/web/policy-file-share.server';
import { policyFileSharePath, type PolicyFileShare } from '../../../../src/web/policy-file-share';
import { structuralLinkInput, structuralTargetFor, type PolicyFileStructuralLink, type StructuralLinkSource } from '../../../../src/web/policy-file-links';
import { readPolicyFileFeed } from '../../../../src/web/policy-file-feed.server';
import { feedRecordSchema, feedResponseSchema, type FeedRecord } from '../../../../src/web/policy-file-feed';
import { PolicyFileEventsError } from '../../../../src/web/policy-file-events.server';
import { createPolicyFileCriteria } from '../../../../src/web/policy-criteria.server';
import { policyCriteriaEditSchema, policyCriteriaPreviewSchema, policyCriteriaSchema, type PolicyCriteria } from '../../../../src/web/policy-criteria';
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
import { PolicyFileCriteriaEditor, PolicyFileCriteriaSummary, type CriteriaActionResult } from '../policy-file-criteria';
import { PolicyFileHistory, policyFileEventPositionFromHash } from '../policy-file-history';
import { listPolicyFileHistoryPage, markPolicyFileHistoryPageRead, type PolicyFileHistoryReadResult } from '../policy-file-history.server';
import { PolicyFileEvidence, type FollowResponse } from '../policy-file-evidence';
import { PolicySetupSummary } from '../policy-setup-summary';
import { languageFromParams, localeHref, useAppLanguage, useLocationHash } from '../root';
import { savedBriefCopy } from '../saved-brief-copy';
import { policyBriefHref, policyFileHref, policyGazetteHref, policySetupHref, policyWatchHref, savedBriefsHref, workspaceHref } from '../workspace-copy';
import { citationLabel, WorkspaceStatuteLookup, type CitationFields, type EvidenceSaveResponse, type LookupResponse } from '../workspace-statute-lookup';
import { workspaceApiRequestResolved } from '../workspace-api.server';
import { workspaceGazetteRequest } from '../workspace-gazette.server';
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
    fileSettings: 'File settings', watchSetup: 'Watch setup', editWatchTerms: 'Edit watch terms', setWatchTerms: 'Set watch terms', noWatchSetup: 'No watch terms are set.', savedSource: 'Saved source',
    criteriaUnavailable: 'Current criteria could not be loaded. Reload this file before editing; no setup draft was created.',
    sourceHint: 'To cite a source, enter both its citation and its HTTPS link.', add: 'Save note', saving: 'Saving…', saved: 'Note saved.',
    invalid: 'Can’t save this note yet. Check the highlighted field.', sourceHttps: 'Source URL must start with https://.',
    sourceRequired: 'Enter a source URL to go with this citation.', citationRequired: 'Enter a citation to go with this source URL.',
    forbidden: 'Your role can read this file.',
    unavailable: 'Couldn’t save the note. Try again.', resubmit: 'Reload the file and try again.', former: 'Former user',
    brief: 'Prepare brief', watch: 'Followed provisions', gazette: 'Canada Gazette',
    fileSections: 'File sections',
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
    metaTitle: 'Dossier', file: 'Dossier', purposeFallback: 'Aucun terme de veille pour le moment.',
    notes: 'Notes de l’équipe', empty: 'Aucune note pour le moment.', write: 'Ajouter une note', addNoteTrigger: 'Ajouter une note…', note: 'Note (obligatoire)', citation: 'Référence', source: 'Adresse de la source',
    fileSettings: 'Réglages du dossier', watchSetup: 'Configuration de la veille', editWatchTerms: 'Modifier les termes de veille', setWatchTerms: 'Définir les termes de veille', noWatchSetup: 'Aucun terme de veille n’est défini.', savedSource: 'Source enregistrée',
    criteriaUnavailable: 'Impossible de charger les critères actuels. Rechargez ce dossier avant de les modifier; aucun brouillon de configuration n’a été créé.',
    sourceHint: 'Pour citer une source, indiquez sa référence et son lien HTTPS.', add: 'Enregistrer la note', saving: 'Enregistrement…', saved: 'Note enregistrée.',
    invalid: 'Impossible d’enregistrer cette note pour le moment. Vérifiez le champ indiqué.', sourceHttps: 'L’adresse de la source doit commencer par https://.',
    sourceRequired: 'Indiquez une adresse de source pour cette référence.', citationRequired: 'Indiquez une référence pour cette adresse de source.',
    forbidden: 'Votre rôle permet de consulter ce dossier.',
    unavailable: 'Impossible d’enregistrer la note. Réessayez.', resubmit: 'Rechargez le dossier et réessayez.', former: 'Ancien compte',
    brief: 'Préparer une note de breffage', watch: 'Dispositions suivies', gazette: 'Gazette du Canada',
    fileSections: 'Sections du dossier',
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
type LinkResult = { state: 'attached' | 'detached' | 'invalid' | 'not-found' | 'unavailable'; recordKey?: string };
type LinkSearchResult = { state: 'ok' | 'invalid' | 'unavailable'; candidates?: FeedRecord[] };
type RelatedSearchResult = { state: 'ok'; data: import('../../../../src/routes/workspace-related').WorkspaceRelatedResponse }
  | { state: 'invalid' | 'unavailable' };
type RelatedSaveResult = { state: 'saved' | 'invalid' | 'unavailable' };
type ShareResult = { state: 'created'; path: string; expiresAt: number } | { state: 'revoked' }
  | { state: 'invalid' | 'unavailable' };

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

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.policy_files');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(env, request, url, params);
  const lookupAvailable = record.workspace.canWritePolicy && Boolean(await workspaceStatuteLookup(env, params.workspaceId));
  const criteriaEditMode = record.workspace.canWritePolicy && url.searchParams.get('criteria') === 'edit';
  try {
    const actor = { ...params, userId };
    const files = createPolicyFiles(database);
    const policyGazette = createPolicyGazette(database);
    const [setup, gazette, typedEvidence, typedGazette, linkResult, shares, history, fileCriteria] = await Promise.all([
      createPolicySetups(database).readFileSetup(actor),
      policyGazette.read(actor),
      files.typedEvidence(actor),
      policyGazette.typedReferences(actor),
      // Links are additive: a load failure surfaces as linksUnavailable in
      // the section below instead of taking the whole file down.
      createPolicyFileStructuralLinks(database).list(actor)
        .then(links => ({ links, linksUnavailable: false }))
        .catch(() => ({ links: [] as PolicyFileStructuralLink[], linksUnavailable: true })),
      // Shares are additive; a missing migration must not take the file down.
      createPolicyFileShares(database).list(actor).catch(() => [] as PolicyFileShare[]),
      listPolicyFileHistoryPage(database, actor, url.searchParams),
      record.workspace.canWritePolicy
        ? (async () => {
          await createPolicyFiles(database).requireLookupAccess(actor);
          return createPolicyFileCriteria(database).read(actor);
        })().catch(() => null)
        : Promise.resolve(null),
    ]);
    const { links, linksUnavailable } = linkResult;
    const canBrief = featureState(context, 'workspace.brief').allowed;
    const briefReady = record.workspace.canWritePolicy && canBrief;
    const checksAvailable = Boolean(await workspaceGazetteRequest(env, workspaceGate(context)));
    const feedEnabled = !criteriaEditMode && featureState(context, 'workspace.file_feed').allowed;
    const committeeRequest = feedEnabled
      ? await workspaceApiRequestResolved(env, params.workspaceId) : null;
    const feedCriteria = fileCriteria?.revision.criteria ?? setup?.draft;
    const feed = await readPolicyFileFeed(database, actor, { committeeRequest: committeeRequest ?? undefined,
      language: languageFromParams(url.searchParams), evidenceSecret: env.APP_AUTH_SECRET, criteria: feedCriteria ?? undefined });
    return data({ ...record, typedSources: [...typedEvidence, ...typedGazette], setup, lanes: gazette.watches, links, linksUnavailable,
      shares, lookupAvailable, briefReady, canBrief, checksAvailable, feed,
      fileCriteria, criteriaEditMode, criteriaOperationId: crypto.randomUUID(),
      historyPage: history.page, historyCursor: history.cursor, historyState: history.state,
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

async function searchLinkCandidates({ context, env, actor, form, headers }: {
  context: Route.ActionArgs['context']; env: AppEnv; actor: Actor; form: FormData; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const query = String(form.get('linkQuery') ?? '').trim();
  const language = form.get('language') === 'fr' ? 'fr' : 'en';
  if (query.length < 2 || query.length > 120) {
    return data<LinkSearchResult>({ state: 'invalid' }, { status: 400, headers });
  }
  const request = await workspaceApiRequestResolved(env, actor.workspaceId);
  if (!request) return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers });
  try {
    const response = await request('/api/workspace/feed', {
      [language === 'fr' ? 'termFr' : 'termEn']: query, language, limit: 12,
    });
    if (response.status !== 200) { await response.body?.cancel(); return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers }); }
    const parsed = feedResponseSchema.safeParse(await response.json());
    if (!parsed.success) return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers });
    const candidates = parsed.data.records
      // The record endpoint used to verify attachments does not resolve bills.
      .filter(record => record.source !== 'bill' && structuralTargetFor(record) !== null)
      .slice(0, 8)
      .map(record => ({ ...record, hiddenExclusionCount: 0, reader: { ...record.reader, path: `?reader=${encodeURIComponent(record.recordKey)}` } }));
    return data<LinkSearchResult>({ state: 'ok', candidates }, { headers });
  } catch {
    return data<LinkSearchResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function attachStructuralLink({ context, env, actor, form, database, headers }: {
  context: Route.ActionArgs['context']; env: AppEnv; actor: Actor; form: FormData; database: D1Database; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const recordKey = String(form.get('recordKey') ?? '').trim();
  if (!recordKey || recordKey.length > 300) return data<LinkResult>({ state: 'invalid' }, { status: 400, headers });
  const request = await workspaceApiRequestResolved(env, actor.workspaceId);
  if (!request) return data<LinkResult>({ state: 'unavailable' }, { status: 503, headers });
  try {
    const response = await request('/api/workspace/record', { recordKey });
    if (response.status !== 200) { await response.body?.cancel(); return data<LinkResult>({ state: 'not-found' }, { status: 404, headers }); }
    const body = (await response.json()) as { record?: unknown };
    const parsed = feedRecordSchema.safeParse(body.record);
    if (!parsed.success) return data<LinkResult>({ state: 'not-found' }, { status: 404, headers });
    const record = parsed.data;
    const targetType = structuralTargetFor(record);
    if (!targetType) return data<LinkResult>({ state: 'invalid' }, { status: 400, headers });
    await createPolicyFileStructuralLinks(database).attach({
      ...actor, source: record.source as StructuralLinkSource, targetType, recordKey: record.recordKey,
      kind: record.kind, title: record.title, officialUrl: record.meta.officialUrl,
      language: record.meta.language, date: record.meta.date,
    });
    return data<LinkResult>({ state: 'attached', recordKey: record.recordKey }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<LinkResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers });
    }
    return data<LinkResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

async function detachStructuralLink({ context, actor, form, database, headers }: {
  context: Route.ActionArgs['context']; actor: Actor; form: FormData; database: D1Database; headers: Headers;
}) {
  requireFeature(context, 'workspace.file_feed');
  const parsed = structuralLinkInput.pick({ source: true, recordKey: true }).safeParse({
    source: form.get('source'), recordKey: form.get('recordKey'),
  });
  if (!parsed.success) return data<LinkResult>({ state: 'invalid' }, { status: 400, headers });
  try {
    await createPolicyFileStructuralLinks(database).detach({ ...actor, ...parsed.data });
    return data<LinkResult>({ state: 'detached', recordKey: parsed.data.recordKey }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<LinkResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers });
    }
    return data<LinkResult>({ state: 'unavailable' }, { status: 503, headers });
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

async function submitShareIntent(options: {
  actor: Actor; form: FormData; intent: string; database: D1Database; headers: Headers;
}) {
  const shares = createPolicyFileShares(options.database);
  try {
    if (options.intent === 'create-share') {
      const durationDays = Number(options.form.get('durationDays'));
      const created = await shares.create(options.actor, { durationDays });
      return data<ShareResult>({ state: 'created', path: policyFileSharePath(created.token), expiresAt: created.expiresAt },
        { headers: options.headers });
    }
    const shareId = String(options.form.get('shareId') ?? '');
    if (!shareId) return data<ShareResult>({ state: 'invalid' }, { status: 400, headers: options.headers });
    await shares.revoke({ ...options.actor, shareId });
    return data<ShareResult>({ state: 'revoked' }, { headers: options.headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      return data<ShareResult>({ state: error.code === 'invalid' ? 'invalid' : 'unavailable' },
        { status: error.status, headers: options.headers });
    }
    return data<ShareResult>({ state: 'unavailable' }, { status: 503, headers: options.headers });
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
}) {
  if (options.intent === 'mark-history-page-read') return submitHistoryPageRead(options);
  if (options.intent === 'flag' || options.intent === 'unflag') {
    return submitFlag({ ...options, intent: options.intent });
  }
  if (options.intent === 'dismiss' || options.intent === 'undismiss') {
    return submitDismissal({ ...options, intent: options.intent });
  }
  if (options.intent === 'related-search') return searchRelated(options);
  if (options.intent === 'related-save') return saveRelated(options);
  if (options.intent === 'create-share' || options.intent === 'revoke-share') return submitShareIntent(options);
  if (options.intent === 'link-search') return searchLinkCandidates(options);
  if (options.intent === 'attach-link') return attachStructuralLink(options);
  if (options.intent === 'detach-link') return detachStructuralLink(options);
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
    if (intent === 'criteria-preview' || intent === 'criteria-save') {
      return submitCriteriaIntent({ context, actor, form, intent, database, headers });
    }
    if (intent === 'save-source-evidence') return saveSourceEvidence(context, files, actor, form, headers);
    if (intent === 'add-source-to-brief') return addSourceToBrief(context, files, actor, form, database, url, headers);
    const feedIntent = await submitFeedIntent({ context, env, actor, files, form, intent, database, headers, url });
    if (feedIntent) return feedIntent;
  }
  if (intent === 'lookup') return runLookup(env, files, actor, form, headers);
  if (intent === 'save-evidence') return saveEvidence(context, files, actor, form, headers);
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

function PolicyFileHeader({ workspace, file, language, pathname, briefReady, purpose }: {
  workspace: PolicyFileData['workspace']; file: PolicyFileData['file']; language: 'en' | 'fr'; pathname: string;
  briefReady: boolean; purpose: string;
}) {
  const t = copy[language];
  const fileHref = policyFileHref(workspace.id, file.id);
  return <>
    <header className="workspace-surface-header policy-file-header">
      <div className="policy-file-header-main">
        <Link to={localeHref(workspaceHref(workspace.id), language)}>{workspace.name}</Link>
        <h1 id="policy-file-title">{file.title}</h1>
        <p className="workspace-surface-description">{purpose}</p>
      </div>
      {workspace.canWritePolicy && briefReady && <Link to={localeHref(policyBriefHref(workspace.id, file.id), language)}
        data-slot="button" className={buttonVariants({ size: 'touch' })}>{t.brief}</Link>}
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

const linkTypeLabels: Record<Language, Record<'bill' | 'study' | 'report' | 'government-response', string>> = {
  en: { bill: 'Bill', study: 'Committee study', report: 'Committee report', 'government-response': 'Government response' },
  fr: { bill: 'Projet de loi', study: 'Étude de comité', report: 'Rapport du comité', 'government-response': 'Réponse du gouvernement' },
};

function structuralLinkInputKeyDown(setLinkOpen: (open: boolean) => void) {
  return (event: { key: string; currentTarget: HTMLInputElement }) => {
    if (event.key !== 'Escape') return;
    setLinkOpen(false);
    event.currentTarget.closest('details')?.querySelector('summary')?.focus();
  };
}

function structuralLinkNotice(state: LinkResult['state'] | undefined, t: typeof copy.en): string | null {
  if (!state) return null;
  if (state === 'attached') return t.attached;
  if (state === 'detached') return t.detached;
  if (state === 'not-found') return t.linkNotFound;
  if (state === 'invalid') return t.linkInvalid;
  return t.linkUnavailable;
}

function PolicyFileStructuralLinks({ links, linksUnavailable = false, language, canWrite, destination }: {
  links: PolicyFileStructuralLink[]; linksUnavailable?: boolean; language: Language; canWrite: boolean; destination: string;
}) {
  const t = copy[language];
  const search = useFetcher<LinkSearchResult>();
  const change = useFetcher<LinkResult>();
  const [query, setQuery] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);
  const candidates = search.data?.state === 'ok' ? search.data.candidates ?? [] : [];
  const notice = structuralLinkNotice(change.data?.state, t);
  return <section className="workspace-section" aria-label={t.linkedRecords}>
    {links.length ? <ul className="workspace-list">
      {links.map(link => <li key={`${link.source}:${link.recordKey}`}>
        <p><strong>{link.officialUrl
          ? <a href={link.officialUrl} target="_blank" rel="noopener noreferrer">{link.title}</a>
          : link.title}</strong></p>
        <p className="muted">{linkTypeLabels[language][link.targetType]} · {link.kind}
          {link.date ? ` · ${link.date}` : ''} · {link.createdBy}</p>
        {canWrite && <change.Form method="post" action={destination}>
          <input type="hidden" name="intent" value="detach-link" />
          <input type="hidden" name="source" value={link.source} />
          <input type="hidden" name="recordKey" value={link.recordKey} />
          <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.detach}>{t.detach}</Button>
        </change.Form>}
      </li>)}
    </ul> : <p className="muted">{linksUnavailable ? t.linksUnavailable
      : canWrite ? t.linkPromptHint : t.noStructuralLinks}</p>}
    {canWrite && !linksUnavailable && <details className="feed-filters" id="structural-links" open={linkOpen}
      onToggle={event => setLinkOpen(event.currentTarget.open)}>
      <summary>{t.addStructuralLink}</summary>
      <search.Form method="post" action={destination} className="workspace-form">
        <input type="hidden" name="intent" value="link-search" />
        <input type="hidden" name="language" value={language} />
        <label htmlFor="structural-link-query">{t.searchRecords}</label>
        <Input id="structural-link-query" name="linkQuery" value={query} onChange={event => setQuery(event.currentTarget.value)}
          onKeyDown={structuralLinkInputKeyDown(setLinkOpen)}
          minLength={2} maxLength={120} required size="touch" />
        <p className="muted">{t.searchRecordsHint}</p>
        <p className="muted">{t.linkNotConnected}</p>
        <Button type="submit" size="touch" pending={search.state !== 'idle'} pendingLabel={t.searching}>{t.search}</Button>
      </search.Form>
      {search.data?.state === 'invalid' && <p className="workspace-field-error" role="alert">{t.linkInvalid}</p>}
      {search.data?.state === 'unavailable' && <p className="muted">{t.linkUnavailable}</p>}
      {search.data?.state === 'ok' && candidates.length === 0 && <p className="muted">{t.linkNoCandidates}</p>}
      {candidates.length > 0 && <ul className="workspace-list">
        {candidates.map(candidate => {
          const target = structuralTargetFor(candidate);
          return <li key={candidate.recordKey}>
            <p><strong>{candidate.title}</strong></p>
            <p className="muted">{target ? linkTypeLabels[language][target] : candidate.kind}
              {candidate.meta.date ? ` · ${candidate.meta.date}` : ''}</p>
            <change.Form method="post" action={destination}>
              <input type="hidden" name="intent" value="attach-link" />
              <input type="hidden" name="recordKey" value={candidate.recordKey} />
              <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.attach}>{t.attach}</Button>
            </change.Form>
          </li>;
        })}
      </ul>}
    </details>}
    {notice && <p role="status">{notice}</p>}
  </section>;
}


const shareCopy = {
  en: { title: 'Share a preview', hint: 'Members only: anyone with this link must sign in and already be able to read this file. The preview is read-only and expires at the date shown.',
    create: 'Create share link', duration: 'Link duration', shareLink: 'Share link', days: (n: number) => `${n} days`, created: 'Share link created. Copy it now — it is shown only once.',
    views: (n: number) => `${n} ${n === 1 ? 'view' : 'views'}`, revoke: 'Revoke',
    active: 'Active', expired: 'Expired', revoked: 'Revoked',
    invalid: 'Choose 7 or 30 days.', unavailable: 'Sharing is unavailable right now.',
    expiresOn: (d: string) => `Expires ${d}`,
    revokeConfirm: (d: string) => 'Revoke this share link? It expires on ' + d + '. Anyone using it will lose access right away.',
    shareRevoked: 'Share revoked.' },
  fr: { title: 'Partager un aperçu', hint: 'Membres seulement : toute personne ouvrant ce lien doit se connecter et déjà pouvoir lire ce dossier. L’aperçu est en lecture seule et expire à la date affichée.',
    create: 'Créer un lien de partage', duration: 'Durée du lien', shareLink: 'Lien de partage', days: (n: number) => `${n} jours`, created: 'Lien de partage créé. Copiez-le dès maintenant — il n’est affiché qu’une fois.',
    views: (n: number) => `${n} consultation${n === 1 ? '' : 's'}`, revoke: 'Révoquer',
    active: 'Actif', expired: 'Expiré', revoked: 'Révoqué',
    invalid: 'Choisissez 7 ou 30 jours.', unavailable: 'Le partage est indisponible pour le moment.',
    expiresOn: (d: string) => `Expire le ${d}`,
    revokeConfirm: (d: string) => 'Révoquer ce lien de partage? Il expire le ' + d + '. Toute personne l’utilisant perdra l’accès immédiatement.',
    shareRevoked: 'Partage révoqué.' },
} as const;

function PolicyFileShares({ shares, canWrite, destination, language }: {
  shares: PolicyFileShare[]; canWrite: boolean; destination: string; language: Language;
}) {
  const t = shareCopy[language];
  const change = useFetcher<ShareResult>();
  if (!canWrite && !shares.length) return null;
  const created = change.data?.state === 'created' ? change.data : null;
  const time = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  const statusLabel = { active: t.active, expired: t.expired, revoked: t.revoked } as const;
  return <section className="workspace-section" aria-label={t.title}>
    <p className="muted">{t.hint}</p>
    {canWrite && <change.Form method="post" action={destination} className="workspace-form">
      <input type="hidden" name="intent" value="create-share" />
      <label htmlFor="share-duration">{t.duration}</label>
      <select id="share-duration" name="durationDays" defaultValue="7">
        <option value="7">{t.days(7)}</option>
        <option value="30">{t.days(30)}</option>
      </select>
      <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.create}>{t.create}</Button>
    </change.Form>}
    {created && <p role="status">{t.created} <input readOnly aria-label={t.shareLink} value={created.path}
      onFocus={event => event.currentTarget.select()} /></p>}
    {change.data?.state === 'invalid' && <p role="alert">{t.invalid}</p>}
    {change.data?.state === 'unavailable' && <p role="alert">{t.unavailable}</p>}
    {change.data?.state === 'revoked' && <p role="status">{t.shareRevoked}</p>}
    {shares.length > 0 && <ul className="workspace-list">
      {shares.map(share => <li key={share.id}>
        <p><strong>{statusLabel[share.status]}</strong> · {t.expiresOn(time.format(share.expiresAt))}</p>
        <p className="muted">{share.createdBy} · {time.format(share.createdAt)} · {t.views(share.accessCount)}</p>
        {canWrite && share.canRevoke && <change.Form method="post" action={destination}
          onSubmit={event => { if (!window.confirm(t.revokeConfirm(time.format(share.expiresAt)))) event.preventDefault(); }}>
          <input type="hidden" name="intent" value="revoke-share" />
          <input type="hidden" name="shareId" value={share.id} />
          <Button type="submit" size="touch" pending={change.state !== 'idle'} pendingLabel={t.revoke}>{t.revoke}</Button>
        </change.Form>}
      </li>)}
    </ul>}
  </section>;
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

function PolicyFileSettings({ language, workspace, fileId, setup, fileCriteria, lanes, checksAvailable, links, linksUnavailable, shares, criteriaEditHref, destination, feedEnabled }: {
  language: Language; workspace: PolicyFileData['workspace']; setup: PolicyFileData['setup']; lanes: PolicyFileData['lanes'];
  fileId: string;
  fileCriteria: PolicyFileData['fileCriteria'];
  checksAvailable: boolean; links: PolicyFileData['links']; linksUnavailable: boolean; shares: PolicyFileData['shares'];
  criteriaEditHref: string; destination: string; feedEnabled: boolean;
}) {
  const t = copy[language];
  const canWrite = workspace.canWritePolicy;
  return <section className="workspace-section policy-file-settings" aria-labelledby="policy-file-settings-title">
    <h2 id="policy-file-settings-title">{t.fileSettings}</h2>
    <details className="file-settings-item" id="file-settings-watch">
      <summary>{t.watchSetup}</summary>
      {canWrite && fileCriteria ? <PolicyFileCriteriaSummary record={fileCriteria} fileId={fileId} language={language} />
        : setup ? <>
        <PolicySetupSummary draft={setup.draft} language={language}
          state={{ stage: 'confirmed', createdLocales: setup.confirmation.createdLocales, lanes, checksAvailable }} />
      </> : !canWrite ? <p className="muted">{t.noWatchSetup}</p> : null}
      {canWrite && <Link className={buttonVariants({ variant: 'outline', size: 'touch' })} to={criteriaEditHref}>
        {fileCriteria || setup ? t.editWatchTerms : t.setWatchTerms}
      </Link>}
    </details>
    {feedEnabled && <details className="file-settings-item" id="file-settings-links">
      <summary>{t.linkedRecords} · {links.length}</summary>
      <PolicyFileStructuralLinks links={links} linksUnavailable={linksUnavailable} language={language}
        canWrite={canWrite} destination={destination} />
    </details>}
    {(canWrite || shares.length > 0) && <details className="file-settings-item" id="file-settings-shares">
      <summary>{shareCopy[language].title} · {shares.length}</summary>
      <PolicyFileShares shares={shares} language={language} canWrite={canWrite} destination={destination} />
    </details>}
  </section>;
}

function PolicyFileContent({ workspace, file, notes, evidence, typedSources, setup, fileCriteria, criteriaEditMode, criteriaOperationId,
  lanes, links, linksUnavailable, shares, lookupAvailable, briefReady, canBrief, checksAvailable,
  feed, historyPage, historyCursor, historyState, feedEnabled, readerEnabled, flagsEnabled, operationId }: PolicyFileData) {
  const language = useAppLanguage();
  const { pathname, search } = useLocation();
  const focusEventPosition = policyFileEventPositionFromHash(useLocationHash());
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
  const feedCriteria = fileCriteria?.revision.criteria ?? setup?.draft;
  const criteriaParams = new URLSearchParams(search);
  criteriaParams.set('criteria', 'edit');
  const criteriaEditHref = `${pathname}?${criteriaParams.toString()}`;
  const purpose = fileCriteria?.revision.criteria.question.trim() || setup?.draft.question.trim() || t.purposeFallback;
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
  const finder = lookupAvailable ? <WorkspaceStatuteLookup language={language} destination={destination} onCite={cite}
    isSaved={(sourceId, sourceLanguage) => typedSources.some(source => source.source === 'statute'
      && source.sourceId === sourceId && source.language === sourceLanguage)} /> : undefined;
  return <section className="workspace-page policy-file" aria-labelledby="policy-file-title">
    <PolicyFileHeader workspace={workspace} file={file} language={language} pathname={pathname}
      briefReady={briefReady} purpose={purpose} />
    {criteriaEditMode && workspace.canWritePolicy && fileCriteria && <PolicyFileCriteriaEditor record={fileCriteria} fileId={file.id}
      fileTitle={file.title} language={language} operationId={criteriaOperationId} action={`${pathname}${search}`} />}
    {criteriaEditMode && workspace.canWritePolicy && !fileCriteria && <section className="workspace-section" role="alert">
      <p>{t.criteriaUnavailable}</p>
      <Link reloadDocument to={`${pathname}${search}`}>{t.resubmit}</Link>
    </section>}
    {!criteriaEditMode && feedEnabled && <PolicyFileFeed feed={feed} language={language} flagsEnabled={flagsEnabled} readerEnabled={readerEnabled}
      setupHref={setupHref} canWrite={workspace.canWritePolicy} canBrief={canBrief} lookupAvailable={lookupAvailable} briefReady={briefReady}
      criteria={{ question: feedCriteria?.question ?? '', termEn: feedCriteria?.termEn ?? '', termFr: feedCriteria?.termFr ?? '' }} />}
    <PolicyFileHistory key={`${historyState}:${historyPage?.snapshot.highWater ?? 'unavailable'}:${historyCursor?.afterPosition ?? 'start'}`}
      page={historyPage} cursor={historyCursor} state={historyState} language={language} focusEventPosition={focusEventPosition} />
    {!criteriaEditMode && <>
      <div className="policy-file-grid policy-file-band">
        <PolicyFileEvidence language={language} evidence={typedSources} canFind={lookupAvailable} destination={destination}
          onCite={workspace.canWritePolicy ? cite : undefined} finder={finder} />
        <PolicyNotes language={language} notes={notes} canWrite={workspace.canWritePolicy} open={noteOpen}
          onOpen={openNote} draft={draft} bodyRef={bodyRef} fetcher={noteFetcher} destination={destination} time={time} />
      </div>
      <PolicyFileSettings language={language} workspace={workspace} fileId={file.id} setup={setup} fileCriteria={fileCriteria}
        lanes={lanes} checksAvailable={checksAvailable} links={links} linksUnavailable={linksUnavailable}
        shares={shares} criteriaEditHref={criteriaEditHref} destination={destination} feedEnabled={feedEnabled} />
    </>}
  </section>;
}

export default function PolicyFile({ loaderData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} />;
  return <PolicyFileContent key={JSON.stringify([loaderData.workspace.id, loaderData.file.id])} {...loaderData} />;
}
