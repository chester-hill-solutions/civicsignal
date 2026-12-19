import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { data, Link, redirect, useFetcher, useLocation, useNavigate, type FetcherWithComponents, type ShouldRevalidateFunctionArgs } from 'react-router';
import { truncate } from '@chester-hill-solutions/corpus';
import { RequestInputError } from '../../../../src/http';
import { briefSourceKey } from '../../../../src/web/brief-citation';
import { assemblePolicyBrief, briefChecksCopy, briefCheckTime, gazetteBriefMetadata, policyBriefCheckKey, policyBriefFingerprint,
  policyBriefSourceKey, briefSkeletonMaxBulletLength, briefSkeletonMaxHeadingLength, briefSkeletonMaxSections,
  type BriefNote, type BriefReferenceSource, type BriefSkeleton } from '../../../../src/web/policy-brief';
import { createPolicyBriefs, createPolicyBriefInput } from '../../../../src/web/policy-briefs.server';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createSavedPolicyBriefs } from '../../../../src/web/policy-saved-briefs.server';
import { briefRevisionReasonInput, briefRevisionReasonMaxLength, policyBriefSkeletonInput, savePolicyBriefInput,
  skeletonKeysInSelection, type SavePolicyBriefInput } from '../../../../src/web/policy-saved-briefs';
import { canonicalJson } from '../../../../src/web/policy-source-evidence';
import { isCompletedProvisionCheck, type CompletedProvisionCheck } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { briefContentCopy, PolicyBriefBody } from '../policy-brief-body';
import { policyBriefCopy, type PolicyBriefCopy } from '../policy-brief-copy';
import { briefEditorDocumentForSave } from '../brief-editor-state';
import { seedBriefDocument } from '../brief-seed';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { briefEditorHref, policyBriefHref, policyFileHref, savedBriefHref } from '../workspace-paths';
import { workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspaceForm, readWorkspacePolicyFile, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-brief';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

// Phase 0 ships the cited-source foundation. Framing and synthesis (policy question,
// prepared by/date, purpose, argument) belong to the next brief slice.
const revisionCopy = {
  en: {
    noSelectionTitle: 'Nothing is selected for this brief yet.',
    noSelectionWithChoices: 'Select items below, or use Add to brief on a feed item to select only that item. Save to file alone never selects an item.',
    noSelectionWithoutChoices: 'This new brief starts empty. Add an item from a feed, or save evidence to this file and select it below. Save to file alone does not select evidence.',
    revisionFrom: (firstLine: string) => `Revision from saved brief: ${firstLine}`,
    revisionHeading: 'Prepare a revision',
    revisionAudience: 'Saving creates a new brief for this policy file. The original brief and its share links stay as they are.',
    revisionMissing: 'Some choices from the original brief are no longer available. Review the preview before saving.',
    revisionReason: 'Reason for this revision (required)', saveRevision: 'Save revision',
    revisionSaved: 'Revision saved.', revisionSkeleton: 'Review and edit the structure before saving.',
    sourceRevision: 'Source revision',
    invalidReason: 'Enter a reason for the revision (up to 500 characters).',
    bulletText: 'Bullet text',
  },
  fr: {
    noSelectionTitle: 'Aucun élément n’est sélectionné pour cette note de breffage.',
    noSelectionWithChoices: 'Sélectionnez des éléments ci-dessous, ou utilisez « Ajouter à la note de breffage » sur un élément du fil pour sélectionner uniquement cet élément. « Enregistrer dans le dossier » ne sélectionne jamais un élément.',
    noSelectionWithoutChoices: 'Cette nouvelle note de breffage commence vide. Ajoutez un élément à partir du fil, ou enregistrez des éléments de preuve dans le dossier et sélectionnez-les ci-dessous. « Enregistrer dans le dossier » ne sélectionne rien.',
    revisionFrom: (firstLine: string) => `Révision à partir de la note de breffage enregistrée : ${firstLine}`,
    revisionHeading: 'Préparer une révision',
    revisionAudience: 'L’enregistrement crée une nouvelle note de breffage dans ce dossier. La note originale et ses liens de partage restent inchangés.',
    revisionMissing: 'Certains éléments de la note originale ne sont plus disponibles. Vérifiez l’aperçu avant d’enregistrer.',
    revisionReason: 'Motif de la révision (obligatoire)', saveRevision: 'Enregistrer la révision',
    revisionSaved: 'Révision enregistrée.', revisionSkeleton: 'Vérifiez et modifiez la structure avant d’enregistrer.',
    sourceRevision: 'Version de la source',
    invalidReason: 'Indiquez le motif de la révision (500 caractères au maximum).',
    bulletText: 'Texte du point',
  },
};

const copy = {
  en: { ...policyBriefCopy.en, ...revisionCopy.en },
  fr: { ...policyBriefCopy.fr, ...revisionCopy.fr },
};

type SaveBriefResult = { state: 'saved'; operationId: string; briefId: string }
  | { state: 'invalid' | 'invalidReason' | 'stale' | 'forbidden' | 'unavailable'; operationId?: string };

type SkeletonActionResult = { state: 'skeleton'; skeleton: BriefSkeleton; mode: 'ai' | 'deterministic' }
  | { state: 'invalid' | 'forbidden' | 'unavailable' };

type StartAuthoredResult = { state: 'invalid' | 'forbidden' | 'unavailable' };

function parseJson(value: FormDataEntryValue | null): unknown {
  if (typeof value !== 'string') return undefined;
  try { return JSON.parse(value); } catch { return undefined; }
}

/**
 * Creates version 1 of an authored brief from the selection the author
 * prepared, then opens its editor. The document was seeded in the browser by
 * brief-seed.ts and passed the editor's save boundary there; this action
 * validates it again through the repository's create input, so a forged
 * payload cannot store anything the editor could not.
 */
async function startAuthoredAction({ database, actor, form, headers }: {
  database: D1Database; actor: { workspaceId: string; fileId: string; userId: string }; form: FormData; headers: Headers;
}) {
  const payload = createPolicyBriefInput.safeParse({
    operationId: form.get('operationId'), title: form.get('title'), language: form.get('language'),
    document: parseJson(form.get('document')),
  });
  if (!payload.success) return data<StartAuthoredResult>({ state: 'invalid' }, { status: 400, headers });
  try {
    // The head id is the selection's operation id, so a double submit replays
    // the same brief instead of creating a second one (design 7.6).
    const created = await createPolicyBriefs(database).create(actor, payload.data);
    return redirect(localeHref(briefEditorHref(actor.workspaceId, actor.fileId, created.id), payload.data.language));
  } catch (error) {
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<StartAuthoredResult>({ state: 'forbidden' }, { status: 403, headers });
    }
    if (error instanceof PolicyFileError || error instanceof RequestInputError) {
      return data<StartAuthoredResult>({ state: 'invalid' }, { status: error.status, headers });
    }
    return data<StartAuthoredResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

function parseSelection(form: FormData): unknown {
  const [selection, ...otherSelections] = form.getAll('selection');
  const [expectedFingerprint, ...otherFingerprints] = form.getAll('expectedFingerprint');
  if (typeof selection !== 'string' || typeof expectedFingerprint !== 'string' || otherSelections.length || otherFingerprints.length) return null;
  try {
    const value: unknown = JSON.parse(selection);
    return typeof value === 'object' && value !== null ? { ...value, expectedFingerprint } : null;
  } catch {
    return null;
  }
}

function revisionParentFromUrl(url: URL, headers: Headers) {
  const revisionIds = url.searchParams.getAll('revision');
  if (revisionIds.length > 1 || revisionIds[0] === '') throw new Response(null, { status: 404, headers });
  return revisionIds[0] ?? null;
}

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const resolved = resolvedWorkspace(gate);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(
    { database: gate.database, userId: gate.userId, headers: gate.headers }, params, resolved);
  if (!record.workspace.canWritePolicy) throw new Response(null, { status: 403, headers });
  const revisionBriefId = revisionParentFromUrl(url, headers);
  const addKeys = url.searchParams.getAll('add');
  if (addKeys.length > 1) throw new Response(null, { status: 400, headers });
  const requestedAddKey = addKeys[0] ?? null;
  try {
    const actor = { userId, workspaceId: record.workspace.id, fileId: record.file.id };
    const files = createPolicyFiles(database);
    const savedBriefs = createSavedPolicyBriefs(database);
    const [sources, gazette, { watches }, revision, addSourceKey] = await Promise.all([
      files.typedEvidence(actor), createPolicyGazette(database).typedReferences(actor), files.readWatches(actor, resolved),
      revisionBriefId !== null ? savedBriefs.read({ ...actor, briefId: revisionBriefId }) : Promise.resolve(null),
      requestedAddKey !== null
        ? savedBriefs.resolveAddToBrief(actor, requestedAddKey)
        : Promise.resolve(null),
    ]);
    const checks = watches.filter(isCompletedProvisionCheck);
    const language = languageFromParams(url.searchParams);
    const availableSourceKeys = new Set([...sources, ...gazette].map(policyBriefSourceKey));
    if (addSourceKey !== null && !availableSourceKeys.has(addSourceKey)) throw new PolicyFileError('not-found');
    const parentSelection = initialBriefSelection({ sources, gazette, notes: record.notes, checks, snapshot: revision?.snapshot ?? null });
    const initialSelection = addSourceKey === null || parentSelection.sourceKeys.includes(addSourceKey) ? parentSelection
      : { ...parentSelection, sourceKeys: [...parentSelection.sourceKeys, addSourceKey] };
    const skeleton = revision ? initialRevisionSkeleton(revision.snapshot.skeleton, parentSelection.sourceKeys) : undefined;
    const initial = assemblePolicyBrief({ title: record.file.title, language,
      sources: [...sources, ...gazette].filter(source => initialSelection.sourceKeys.includes(policyBriefSourceKey(source))),
      notes: record.notes.filter(note => initialSelection.noteIds.includes(note.id)),
      checks: checks.filter(check => initialSelection.checkKeys.includes(policyBriefCheckKey(check))),
      skeleton: revision?.language === language ? skeleton : undefined });
    const unavailable = revision !== null && (
      parentSelection.sourceKeys.length < revision.snapshot.references.length ||
      parentSelection.noteIds.length < revision.snapshot.notes.length ||
      parentSelection.checkKeys.length < revision.snapshot.provisionChecks.length);
    return data({ workspaceId: actor.workspaceId, file: record.file, sources, notes: record.notes,
      gazette, checks, revision: revision ? { id: revision.id, firstLine: revision.firstLine, language: revision.language,
        skeleton, unavailable } : null, initialSelection,
      operationIds: { en: crypto.randomUUID(), fr: crypto.randomUUID() }, initialFingerprint: await policyBriefFingerprint(initial.text),
      lookupAvailable: Boolean(await workspaceStatuteLookup(env, actor.workspaceId)),
      briefAiAllowed: featureState(context, 'workspace.brief_ai').allowed, denied: null }, { headers });
  } catch (error) {
    if (error instanceof PolicyFileError) {
      const status = requestedAddKey !== null && error.status === 409 ? 404 : error.status;
      throw new Response(null, { status, headers });
    }
    return workspaceReadError(error, headers);
  }
}

async function skeletonAction({ context, env, database, actor, form, headers }: {
  context: Route.ActionArgs['context']; env: AppEnv; database: D1Database;
  actor: { workspaceId: string; fileId: string; userId: string }; form: FormData; headers: Headers;
}) {
  requireFeature(context, 'workspace.brief_ai');
  try {
    const languageValue = form.get('language');
    const sourceKeysValue = form.get('sourceKeys');
    const noteIdsValue = form.get('noteIds');
    if ((languageValue !== 'en' && languageValue !== 'fr') || typeof sourceKeysValue !== 'string' || typeof noteIdsValue !== 'string') {
      return data<SkeletonActionResult>({ state: 'invalid' }, { status: 400, headers });
    }
    let sourceKeys: unknown;
    let noteIds: unknown;
    try { sourceKeys = JSON.parse(sourceKeysValue); noteIds = JSON.parse(noteIdsValue); }
    catch { return data<SkeletonActionResult>({ state: 'invalid' }, { status: 400, headers }); }
    const result = await createSavedPolicyBriefs(database, { ai: env.AI }).skeleton(actor, { language: languageValue, sourceKeys, noteIds });
    return data<SkeletonActionResult>({ state: 'skeleton', skeleton: result.skeleton, mode: result.mode }, { headers });
  } catch (error) {
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<SkeletonActionResult>({ state: 'forbidden' }, { status: 403, headers });
    }
    if (error instanceof PolicyFileError || error instanceof RequestInputError) {
      return data<SkeletonActionResult>({ state: 'invalid' }, { status: 400, headers });
    }
    return data<SkeletonActionResult>({ state: 'unavailable' }, { status: 503, headers });
  }
}

export async function action({ context, request, url, params }: Route.ActionArgs) {
  requireFeature(context, 'workspace.brief');
  if (request.method !== 'POST') throw new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const env = context.get(appEnv);
  const gate = workspaceGate(context);
  const { database, headers } = gate;
  const actor = { ...params, userId: gate.userId };
  const parentBriefId = revisionParentFromUrl(url, headers);
  let operationId: string | undefined;
  try {
    const form = await readWorkspaceForm(request);
    if (form.get('intent') === 'start-authored') return startAuthoredAction({ database, actor, form, headers });
    if (form.get('intent') === 'skeleton') return skeletonAction({ context, env, database, actor, form, headers });
    await createPolicyFiles(database).requireLookupAccess(actor);
    const parsed = savePolicyBriefInput.safeParse(parseSelection(form));
    const postedParents = form.getAll('revisionParentId');
    const reasons = form.getAll('revisionReason');
    if (!parsed.success || parsed.data.revision || form.has('intent') ||
        (parentBriefId === null ? postedParents.length !== 0 || reasons.length !== 0
          : postedParents.length !== 1 || postedParents[0] !== parentBriefId)) {
      return data<SaveBriefResult>({ state: 'invalid' }, { status: 400, headers });
    }
    operationId = parsed.data.operationId;
    const reason = briefRevisionReasonInput.safeParse(reasons.length === 1 ? reasons[0] : null);
    if (parentBriefId !== null && !reason.success) {
      return data<SaveBriefResult>({ state: 'invalidReason', operationId }, { status: 400, headers });
    }
    const revision = parentBriefId !== null && reason.success ? { parentBriefId, reason: reason.data } : undefined;
    const { id } = await createSavedPolicyBriefs(database).save({ ...actor, ...parsed.data, revision });
    return data<SaveBriefResult>({ state: 'saved', operationId, briefId: id }, { headers });
  } catch (error) {
    if ((error instanceof PolicyFileError || error instanceof WorkspaceAccessError) && error.status === 404) {
      throw new Response(null, { status: 404, headers });
    }
    if (error instanceof WorkspaceAccessError && error.status === 403) {
      return data<SaveBriefResult>({ state: 'forbidden', operationId }, { status: 403, headers });
    }
    if (error instanceof PolicyFileError || error instanceof RequestInputError) {
      return data<SaveBriefResult>({ state: error.status === 409 ? 'stale' : 'invalid', operationId }, { status: error.status, headers });
    }
    return data<SaveBriefResult>({ state: 'unavailable', operationId }, { status: 503, headers });
  }
}

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function shouldRevalidate({ formMethod, actionStatus, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) {
  return (formMethod === 'POST' && actionStatus === 409) || defaultShouldRevalidate;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].metaTitle} · CivicSignal` }];
}

function Selection({ label, lang, checked, onChange, children }: {
  label: string; lang?: string; checked: boolean; onChange: (checked: boolean) => void; children: ReactNode;
}) {
  return <label className="policy-brief-choice">
    <input type="checkbox" checked={checked} onChange={event => onChange(event.currentTarget.checked)} />
    <span><strong lang={lang}>{label}</strong>{children}</span>
  </label>;
}

type BriefData = Extract<Route.ComponentProps['loaderData'], { denied: null }>;
type SourceKind = 'source' | 'gazette' | 'empty';
type SaveSelection = Omit<SavePolicyBriefInput, 'expectedFingerprint' | 'revision'>;
type BriefSelectionSnapshot = Pick<ReturnType<typeof assemblePolicyBrief>, 'references' | 'notes' | 'provisionChecks'>;
export type InitialBriefSelection = { sourceKeys: string[]; noteIds: string[]; checkKeys: string[] };

export function consumeAddFromLocation(location: { pathname: string; search: string; hash: string }) {
  const params = new URLSearchParams(location.search);
  if (!params.has('add')) return null;
  params.delete('add');
  const search = params.toString();
  return `${location.pathname}${search ? `?${search}` : ''}${location.hash}`;
}

/** Use only the server-resolved saved snapshot for revision defaults. New drafts are always empty. */
export function initialBriefSelection({ sources, gazette, notes, checks, snapshot, addSourceKey }: {
  sources: readonly BriefReferenceSource[]; gazette: readonly BriefReferenceSource[];
  notes: readonly BriefNote[]; checks: readonly CompletedProvisionCheck[]; snapshot: BriefSelectionSnapshot | null;
  addSourceKey?: string | null;
}): InitialBriefSelection {
  const availableSources = [...sources, ...gazette];
  const availableSourceKeys = new Set(availableSources.map(policyBriefSourceKey));
  const snapshotSourceKeys = new Set<string>();
  for (const { source } of snapshot?.references ?? []) {
    const exactKey = policyBriefSourceKey(source);
    if (availableSourceKeys.has(exactKey)) {
      snapshotSourceKeys.add(exactKey);
      continue;
    }
    if (source.source !== undefined || source.revisionId !== undefined || source.revisionBasis !== undefined || source.sourceEvent) continue;
    const sourceKind = source.gazette ? 'gazette' : 'statute';
    // V1 snapshots have no revision key. Match their saved metadata only when it names one current identity.
    const legacyMatches = availableSources.filter(candidate => {
      const candidateKind = candidate.source ?? (candidate.gazette ? 'gazette' : 'statute');
      const sourceIdMatches = sourceKind === 'gazette'
        ? candidate.source === 'gazette' && !candidate.sourceEvent &&
          candidate.revisionBasis === 'legacy-opaque-gazette-key-metadata-fingerprint-v1' && candidate.sourceId === source.sourceId
        : candidate.revisionBasis === 'legacy-metadata-fingerprint-v1' && candidate.sourceId === source.sourceId;
      if (candidateKind !== sourceKind || !sourceIdMatches || candidate.language !== source.language ||
          candidate.citation !== source.citation || (candidate.officialUrl ?? candidate.sourceUrl) !== (source.officialUrl ?? source.sourceUrl)) {
        return false;
      }
      if (!source.gazette) return true;
      return candidate.gazette?.part === source.gazette.part && candidate.gazette.kind === source.gazette.kind &&
        candidate.gazette.publicationDate === source.gazette.publicationDate && candidate.gazette.observedAt === source.gazette.observedAt;
    });
    if (legacyMatches.length === 1) snapshotSourceKeys.add(policyBriefSourceKey(legacyMatches[0]!));
  }
  if (addSourceKey) snapshotSourceKeys.add(addSourceKey);
  const snapshotNotes = new Map(snapshot?.notes.map(({ note }) => [note.id, note]));
  const snapshotChecks = new Map(snapshot?.provisionChecks.map(({ watch }) => [policyBriefCheckKey(watch), watch]));
  return {
    sourceKeys: [...availableSourceKeys].filter(key => snapshotSourceKeys.has(key)),
    noteIds: notes.filter(({ id, author, body, sourceUrl, citation }) => {
      const saved = snapshotNotes.get(id);
      return saved && saved.author === author && saved.body === body && saved.sourceUrl === sourceUrl && saved.citation === citation;
    }).map(note => note.id),
    checkKeys: checks.map(watch => {
      const key = policyBriefCheckKey(watch);
      return canonicalJson(watch) === canonicalJson(snapshotChecks.get(key)) ? key : null;
    }).filter(key => key !== null),
  };
}

export function initialRevisionSkeleton(skeleton: unknown, sourceKeys: readonly string[]): BriefSkeleton | undefined {
  const parsed = policyBriefSkeletonInput.safeParse(skeleton);
  // Never remap a stored bullet's citation onto a different source identity.
  return parsed.success && skeletonKeysInSelection(parsed.data, sourceKeys) ? parsed.data : undefined;
}

function BriefSaveStatus({ pending, feedback }: { pending: boolean; feedback?: string }) {
  if (pending || !feedback) return null;
  return <p id="brief-save-feedback" className="policy-brief-save-feedback" role="status">{feedback}</p>;
}

function BriefSaveControls({ canCopy, selection, initialFingerprint, text, workspaceId, fileId, revisionId, reason, onReasonChange, fallbackResult, onCopy }: {
  canCopy: boolean; selection: SaveSelection; initialFingerprint: string; text: string; workspaceId: string; fileId: string;
  revisionId?: string; reason: string; onReasonChange: (reason: string) => void;
  fallbackResult: SaveBriefResult | undefined; onCopy: () => Promise<void>;
}) {
  const t = copy[selection.language];
  const fetcher = useFetcher<SaveBriefResult>();
  const submitting = useRef(false);
  const [digesting, setDigesting] = useState(false);
  const [localFailure, setLocalFailure] = useState<string | null>(null);
  const actionParams = new URLSearchParams();
  if (revisionId) actionParams.set('revision', revisionId);
  if (selection.language === 'fr') actionParams.set('lang', selection.language);
  const destination = `${policyBriefHref(workspaceId, fileId)}${actionParams.size ? `?${actionParams}` : ''}`;
  const response = fetcher.data ?? fallbackResult;
  const result = response && (!response.operationId || response.operationId === selection.operationId) ? response : undefined;
  const saved = result?.state === 'saved' ? result : null;
  const invalidReason = result?.state === 'invalidReason';
  const pending = digesting || fetcher.state !== 'idle';
  const feedback = localFailure === selection.operationId ? t.unavailable
    : revisionId && saved ? t.revisionSaved : result && t[result.state];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canCopy || saved || submitting.current || fetcher.state !== 'idle') return;
    const form = new FormData(event.currentTarget);
    submitting.current = true;
    setDigesting(true);
    setLocalFailure(null);
    try {
      form.set('expectedFingerprint', await policyBriefFingerprint(text));
      await fetcher.submit(form, { method: 'POST', action: destination });
    } catch {
      setLocalFailure(selection.operationId);
    } finally {
      submitting.current = false;
      setDigesting(false);
    }
  }

  return <fetcher.Form method="post" action={destination} onSubmit={submit} aria-labelledby="brief-preview-title" className="policy-brief-content">
    <input type="hidden" name="selection" value={JSON.stringify(selection)} />
    <input type="hidden" name="expectedFingerprint" value={initialFingerprint} />
    {revisionId && <input type="hidden" name="revisionParentId" value={revisionId} />}
    <div className="policy-brief-preview-head">
      <h3 id="brief-preview-title">{t.preview}</h3>
      {revisionId && <div>
        <label htmlFor="brief-revision-reason">{t.revisionReason}</label>
        <Textarea id="brief-revision-reason" name="revisionReason" value={reason} rows={2} required maxLength={briefRevisionReasonMaxLength}
          aria-invalid={invalidReason} aria-describedby={invalidReason ? 'brief-save-feedback' : 'brief-save-audience'}
          onChange={event => onReasonChange(event.currentTarget.value)} />
      </div>}
      <div className="policy-brief-controls">
        <Button type={saved ? 'button' : 'submit'} size="lg" variant={saved ? 'secondary' : 'default'} isDisabled={!canCopy || pending}
          aria-disabled={Boolean(saved)}
          aria-describedby={canCopy ? 'brief-save-audience' : 'brief-copy-readiness'}>{pending ? t.saving : saved ? t.savedAction : revisionId ? t.saveRevision : t.save}</Button>
        <Button type="button" size="lg" variant="outline" onPress={onCopy} isDisabled={!canCopy}
          aria-describedby={canCopy ? undefined : 'brief-copy-readiness'}>{t.copy}</Button>
      </div>
    </div>
    {canCopy && <p id="brief-save-audience" className="muted">{revisionId ? t.revisionAudience : t.audience}</p>}
    <BriefSaveStatus pending={pending} feedback={feedback} />
    {saved && <div className="policy-file-actions">
      <Link to={localeHref(savedBriefHref(workspaceId, fileId, saved.briefId), selection.language)}>{t.open}</Link>
    </div>}
  </fetcher.Form>;
}

/**
 * The authored-brief entry: one POST that creates version 1 from the prepared
 * selection and redirects to the editor. The seed document is built by
 * brief-seed.ts and filtered by the editor's save boundary, so the payload is
 * exactly what the editor itself could save.
 */
function StartAuthoredControls({ t, document, title, language, operationId, workspaceId, fileId }: {
  t: PolicyBriefCopy; document: string | null; title: string; language: 'en' | 'fr';
  operationId: string; workspaceId: string; fileId: string;
}) {
  const fetcher = useFetcher<StartAuthoredResult>();
  const destination = localeHref(policyBriefHref(workspaceId, fileId), language);
  const pending = fetcher.state !== 'idle';
  const failed = fetcher.data !== undefined;
  return <fetcher.Form method="post" action={destination} className="policy-brief-content">
    <input type="hidden" name="intent" value="start-authored" />
    <input type="hidden" name="operationId" value={operationId} />
    <input type="hidden" name="title" value={title} />
    <input type="hidden" name="language" value={language} />
    <input type="hidden" name="document" value={document ?? ''} />
    <div className="policy-file-actions">
      <Button type="submit" size="touch" variant="outline" isDisabled={pending || document === null}
        aria-describedby="brief-authored-hint">{pending ? t.startingAuthored : t.startAuthored}</Button>
    </div>
    <p className="muted" id="brief-authored-hint">{t.authoredHint}</p>
    {document === null && <p className="muted" role="alert">{t.startAuthoredBlocked}</p>}
    {failed && <p className="muted" role="alert">{t.authoredFailed}</p>}
  </fetcher.Form>;
}

function BriefPreview({ brief, title, language, fileHref, sourceKind, lookupAvailable, copyState, controls }: {
  brief: ReturnType<typeof assemblePolicyBrief>; title: string; language: keyof typeof copy; fileHref: string;
  sourceKind: SourceKind; lookupAvailable: boolean; copyState: boolean | undefined; controls: ReactNode;
}) {
  const t = copy[language];
  const canCopy = brief.references.length > 0;
  return <section id="brief-preview" className="workspace-section policy-brief-preview" aria-labelledby="brief-preview-title" tabIndex={-1}>
    {canCopy ? controls : <div id="brief-copy-readiness" className="workspace-notice" role="status">
      <h2 id="brief-preview-title">{t.preview}</h2>
      <p>{sourceKind === 'empty' ? t.blocked : sourceKind === 'gazette' ? t.selectGazette : t.selectSource}</p>
      <Link to={fileHref}>{t.backToFile}</Link>
    </div>}
    {copyState !== undefined && <p className="policy-brief-save-feedback" role="status">{copyState ? t.copied : t.manual}</p>}
    {copyState === false && <label>{t.plainText}<Textarea rows={8} readOnly value={brief.text} /></label>}
    <PolicyBriefBody brief={brief} title={title} language={language} />
  </section>;
}

function pruneSkeleton(skeleton: BriefSkeleton, sourceKeys: ReadonlySet<string>): BriefSkeleton {
  return { sections: skeleton.sections.map(section => ({ heading: section.heading,
    bullets: section.bullets.filter(bullet => !bullet.sourceKey || sourceKeys.has(bullet.sourceKey)) }))
    .filter(section => section.heading.trim()) };
}

function SkeletonPanel({ t, language, allowed, revising, sourceKeys, noteIds, referenceNumbers, sections, activeCount, mode, drafting, failed, fetcher, onDraftSubmit, onUpdateSection, onUpdateSkeleton, workspaceId, fileId }: {
  t: typeof copy.en; language: 'en' | 'fr'; allowed: boolean; revising: boolean; sourceKeys: string[]; noteIds: string[];
  referenceNumbers: ReadonlyMap<string, number>; sections: BriefSkeleton['sections']; activeCount: number;
  mode: 'ai' | 'deterministic' | null; drafting: boolean; failed: boolean;
  fetcher: FetcherWithComponents<SkeletonActionResult>;
  onDraftSubmit: () => void;
  onUpdateSection: (index: number, patch: Partial<BriefSkeleton['sections'][number]>) => void;
  onUpdateSkeleton: (updater: (current: BriefSkeleton) => BriefSkeleton) => void;
  workspaceId: string; fileId: string;
}) {
  return <fieldset className="workspace-section">
    <legend>{t.skeletonTitle}</legend>
    {allowed || revising ? <>
      {!revising && <>
        <details className="policy-brief-disclosure">
          <summary className="min-h-11">{t.skeletonHelp}</summary>
          <p className="muted">{t.skeletonHint}</p>
        </details>
        <fetcher.Form method="post" action={localeHref(policyBriefHref(workspaceId, fileId), language)} onSubmit={onDraftSubmit}>
          <input type="hidden" name="intent" value="skeleton" />
          <input type="hidden" name="language" value={language} />
          <input type="hidden" name="sourceKeys" value={JSON.stringify(sourceKeys)} />
          <input type="hidden" name="noteIds" value={JSON.stringify(noteIds)} />
          <Button type="submit" size="sm" variant="outline" isDisabled={sourceKeys.length === 0 || drafting}
            aria-describedby={sourceKeys.length === 0 ? 'brief-skeleton-source-hint' : undefined}>
            {drafting ? t.drafting : t.draftSkeleton}</Button>
        </fetcher.Form>
        {sourceKeys.length === 0 && <p className="muted" id="brief-skeleton-source-hint">{t.skeletonNeedsSource}</p>}
        {failed && <p className="muted" role="status">{t.skeletonFailed}</p>}
      </>}
      {activeCount > 0 && (mode || revising) && <p className="muted">{revising ? t.revisionSkeleton : mode === 'ai' ? t.skeletonAi : t.skeletonGrouped}</p>}
      {sections.map((section, sectionIndex) => <div key={sectionIndex} className="policy-brief-skeleton-section">
        <label>{t.sectionHeading}{' '}
          <input value={section.heading} maxLength={briefSkeletonMaxHeadingLength}
            onChange={event => onUpdateSection(sectionIndex, { heading: event.currentTarget.value })} />
        </label>
        {section.bullets.length > 0 && <ul>{section.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>
          {revising ? <label>{t.bulletText}
            <Textarea value={bullet.text} maxLength={briefSkeletonMaxBulletLength} onChange={event => {
              const text = event.currentTarget.value;
              onUpdateSection(sectionIndex, { bullets: section.bullets.map((item, i) => i === bulletIndex ? { ...item, text } : item) });
            }} />
          </label> : <span>{bullet.text}</span>}
          {bullet.sourceKey && referenceNumbers.get(bullet.sourceKey)
            ? <span className="muted"> [{referenceNumbers.get(bullet.sourceKey)}]</span> : null}{' '}
          <Button type="button" size="xs" variant="outline" aria-label={t.removeBullet}
            onPress={() => onUpdateSection(sectionIndex, { bullets: section.bullets.filter((_, i) => i !== bulletIndex) })}>×</Button>
        </li>)}</ul>}
        <Button type="button" size="xs" variant="outline"
          onPress={() => onUpdateSkeleton(current => ({ sections: current.sections.filter((_, i) => i !== sectionIndex) }))}>{t.removeSection}</Button>
      </div>)}
      <div className="policy-file-actions">
        <Button type="button" size="sm" variant="outline" isDisabled={sections.length >= briefSkeletonMaxSections}
          onPress={() => onUpdateSkeleton(current => ({ sections: [...current.sections, { heading: '', bullets: [] }] }))}>{t.addSection}</Button>
        {sections.length > 0 && <Button type="button" size="sm" variant="outline"
          onPress={() => onUpdateSkeleton(() => ({ sections: [] }))}>{t.clearSkeleton}</Button>}
      </div>
    </> : <p className="muted">{t.skeletonLocked}</p>}
  </fieldset>;
}

/** The authored seed keys citations by the canonical brief-citation identity. */
function seedSkeletonFor(skeleton: BriefSkeleton, sources: readonly { sourceId: string; language: 'en' | 'fr'; gazette?: unknown }[]): BriefSkeleton {
  const canonical = new Map<string, string>();
  for (const source of sources) {
    const key = briefSourceKey(source);
    canonical.set(key, key);
    canonical.set(policyBriefSourceKey(source), key);
  }
  return { sections: skeleton.sections.map(section => ({ ...section,
    bullets: section.bullets.map(bullet => bullet.sourceKey && canonical.has(bullet.sourceKey)
      ? { ...bullet, sourceKey: canonical.get(bullet.sourceKey) } : bullet) })) };
}

function BriefEditor({ workspaceId, file, sources, notes, gazette, checks, revision, initialSelection, lookupAvailable, briefAiAllowed, initialFingerprint,
  operationIds: initialOperationIds, fallbackResult }: BriefData & { fallbackResult: SaveBriefResult | undefined }) {
  const location = useLocation();
  const navigate = useNavigate();
  const language = useAppLanguage();
  const t = copy[language];
  const bodyCopy = briefContentCopy[language];
  const checkCopy = briefChecksCopy[language];
  const [operationIds, setOperationIds] = useState(() => fallbackResult?.operationId
    ? { ...initialOperationIds, [language]: fallbackResult.operationId } : initialOperationIds);
  const [selectedSources, setSelectedSources] = useState(() => new Set(initialSelection.sourceKeys));
  const [selectedNotes, setSelectedNotes] = useState<Set<string>>(() => new Set(initialSelection.noteIds));
  const [selectedChecks, setSelectedChecks] = useState<Set<string>>(() => new Set(initialSelection.checkKeys));
  const [reason, setReason] = useState('');
  const [skeletons, setSkeletons] = useState<Record<'en' | 'fr', BriefSkeleton>>(() => ({
    en: revision?.language === 'en' && revision.skeleton ? revision.skeleton : { sections: [] },
    fr: revision?.language === 'fr' && revision.skeleton ? revision.skeleton : { sections: [] },
  }));
  const [skeletonModes, setSkeletonModes] = useState<Record<'en' | 'fr', 'ai' | 'deterministic' | null>>({ en: null, fr: null });
  const [skeletonLanguage, setSkeletonLanguage] = useState<'en' | 'fr'>(language);
  const skeletonFetcher = useFetcher<SkeletonActionResult>();
  useEffect(() => {
    const destination = consumeAddFromLocation(location);
    if (destination) navigate(destination, { replace: true, preventScrollReset: true });
  }, [location.pathname, location.search, location.hash, navigate]);
  useEffect(() => {
    const result = skeletonFetcher.data;
    if (result?.state === 'skeleton') {
      setSkeletons(current => ({ ...current, [skeletonLanguage]: result.skeleton }));
      setSkeletonModes(current => ({ ...current, [skeletonLanguage]: result.mode }));
    }
  }, [skeletonFetcher.data, skeletonLanguage]);
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean } | null>(null);
  const pickedSources = [...sources, ...gazette].filter(source => selectedSources.has(policyBriefSourceKey(source)));
  const selectedSourceCount = sources.filter(source => selectedSources.has(policyBriefSourceKey(source))).length;
  const selectedGazetteCount = gazette.filter(source => selectedSources.has(policyBriefSourceKey(source))).length;
  const selectedCheckCount = checks.filter(check => selectedChecks.has(policyBriefCheckKey(check))).length;
  const selectedNoteCount = notes.filter(note => selectedNotes.has(note.id)).length;
  let activeSkeleton = pruneSkeleton(skeletons[language], new Set(pickedSources.map(policyBriefSourceKey)));
  const brief = assemblePolicyBrief({ title: file.title, language, skeleton: activeSkeleton,
    sources: pickedSources,
    notes: notes.filter(note => selectedNotes.has(note.id)), checks: checks.filter(check => selectedChecks.has(policyBriefCheckKey(check))) });
  const referenceNumbers = new Map(brief.references.map(({ number, source }) => [policyBriefSourceKey(source), number]));
  const selection: SaveSelection = { operationId: operationIds[language], language, sourceKeys: brief.references.map(({ source }) => policyBriefSourceKey(source)),
    noteIds: brief.notes.map(({ note }) => note.id), checkKeys: brief.provisionChecks.map(({ watch }) => policyBriefCheckKey(watch)),
    skeleton: brief.skeleton.sections.length ? brief.skeleton : undefined };
  const copyState = copyResult?.text === brief.text ? copyResult.ok : undefined;
  const fileHref = localeHref(policyFileHref(workspaceId, file.id), language);
  const briefTitle = file.title.slice(0, 160);
  activeSkeleton = seedSkeletonFor(activeSkeleton, [...sources, ...gazette]);
  const seed = seedBriefDocument({ title: briefTitle, skeleton: activeSkeleton,
    references: brief.references, notes: brief.notes.map(({ note }) => note) });
  const preparedSeed = briefEditorDocumentForSave(seed);
  const sourceKind = sources.length > 0 ? 'source' : gazette.length > 0 ? 'gazette' : 'empty';
  const hasChoices = sourceKind !== 'empty' || checks.length > 0 || notes.length > 0;
  const hasSelection = brief.references.length + brief.notes.length + brief.provisionChecks.length > 0;

  function choose(set: typeof setSelectedSources, key: string, checked: boolean) {
    set(current => {
      const next = new Set(current);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
    setOperationIds({ en: crypto.randomUUID(), fr: crypto.randomUUID() });
    setCopyResult(null);
  }

  function updateSkeleton(updater: (current: BriefSkeleton) => BriefSkeleton) {
    setSkeletons(current => ({ ...current, [language]: updater(current[language]) }));
    setOperationIds({ en: crypto.randomUUID(), fr: crypto.randomUUID() });
    setCopyResult(null);
  }

  function updateSection(index: number, patch: Partial<BriefSkeleton['sections'][number]>) {
    updateSkeleton(current => ({ sections: current.sections.map((section, i) => i === index ? { ...section, ...patch } : section) }));
  }

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(brief.text);
      setCopyResult({ text: brief.text, ok: true });
    } catch {
      setCopyResult({ text: brief.text, ok: false });
    }
  }

  return <>
    <h2 id="brief-title" className="policy-file-page-title">{revision ? t.revisionHeading : t.heading}</h2>
    <p className="workspace-surface-description">{t.description}</p>
    {hasChoices && <p className="muted" id="brief-selection-summary" role="status" aria-live="polite">{t.selectionSummary(brief.references.length, brief.notes.length, brief.provisionChecks.length)}</p>}
    {hasChoices && <a className="policy-add-evidence" href="#brief-preview">{t.preview}</a>}
    <StartAuthoredControls t={t} document={preparedSeed.ok ? JSON.stringify(preparedSeed.document) : null}
      title={briefTitle} language={language} operationId={selection.operationId}
      workspaceId={workspaceId} fileId={file.id} />
    {(revision || !hasSelection) && <div className="workspace-notice">
      {revision && <>
        <p><Link to={localeHref(savedBriefHref(workspaceId, file.id, revision.id), language)}>{t.revisionFrom(revision.firstLine)}</Link></p>
        {revision.unavailable && <p>{t.revisionMissing}</p>}
      </>}
      {!hasSelection && <>
        <strong>{t.noSelectionTitle}</strong>
        {!hasChoices && <Link to={fileHref}>{t.backToFile}</Link>}
        <details className="policy-brief-disclosure">
          <summary className="min-h-11">{t.selectionHelp}</summary>
          <p>{hasChoices ? t.noSelectionWithChoices : t.noSelectionWithoutChoices}</p>
        </details>
      </>}
    </div>}
    <div className={hasChoices ? 'policy-brief-grid' : 'policy-brief-empty'}>
      {hasChoices && <div>
        {sources.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{bodyCopy.sources} <span className="muted">({t.groupSelected(selectedSourceCount, sources.length)})</span></legend>
          {sources.map(source => <Selection key={policyBriefSourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(policyBriefSourceKey(source))} onChange={checked => choose(setSelectedSources, policyBriefSourceKey(source), checked)}>
            <small>{bodyCopy[source.language]}</small>
            {revision && <small>{t.sourceRevision}: <code title={source.revisionId}>{truncate(source.revisionId, 32)}</code></small>}
          </Selection>)}
        </fieldset>}
        {gazette.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.gazette} <span className="muted">({t.groupSelected(selectedGazetteCount, gazette.length)})</span></legend>
          {gazette.map(source => <Selection key={policyBriefSourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(policyBriefSourceKey(source))} onChange={checked => choose(setSelectedSources, policyBriefSourceKey(source), checked)}>
            <small>{bodyCopy[source.language]}</small>
            {revision && <small>{gazetteBriefMetadata(source.gazette, language)}</small>}
          </Selection>)}
        </fieldset>}
        {checks.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{checkCopy.heading} <span className="muted">({t.groupSelected(selectedCheckCount, checks.length)})</span></legend>
          {checks.map(check => <Selection key={policyBriefCheckKey(check)} label={check.citation} lang={check.language}
            checked={selectedChecks.has(policyBriefCheckKey(check))} onChange={checked => choose(setSelectedChecks, policyBriefCheckKey(check), checked)}>
            <small>{checkCopy.latest} · <time dateTime={check.lastCheck.checkedAt}>{briefCheckTime(check.lastCheck.checkedAt, language)}</time></small>
          </Selection>)}
        </fieldset>}
        {notes.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.notes} <span className="muted">({t.groupSelected(selectedNoteCount, notes.length)})</span></legend>
          {notes.map(note => <Selection key={note.id} label={note.author ?? bodyCopy.former} checked={selectedNotes.has(note.id)}
            onChange={checked => choose(setSelectedNotes, note.id, checked)}><small>{truncate(note.body, 220)}</small></Selection>)}
        </fieldset>}
        <SkeletonPanel t={t} language={language} allowed={briefAiAllowed} revising={Boolean(revision)} sourceKeys={selection.sourceKeys} noteIds={selection.noteIds}
          referenceNumbers={referenceNumbers} sections={skeletons[language].sections} activeCount={activeSkeleton.sections.length}
          mode={skeletonModes[language]} drafting={skeletonFetcher.state !== 'idle'}
          failed={Boolean(skeletonFetcher.data && skeletonFetcher.data.state !== 'skeleton')} fetcher={skeletonFetcher}
          onDraftSubmit={() => setSkeletonLanguage(language)} onUpdateSection={updateSection} onUpdateSkeleton={updateSkeleton}
          workspaceId={workspaceId} fileId={file.id} />
      </div>}
      <BriefPreview brief={brief} title={file.title} language={language} fileHref={fileHref} sourceKind={sourceKind}
        lookupAvailable={lookupAvailable} copyState={copyState} controls={
          <BriefSaveControls canCopy={brief.references.length > 0} selection={selection} initialFingerprint={initialFingerprint}
            text={brief.text} workspaceId={workspaceId} fileId={file.id} onCopy={copyBrief} fallbackResult={fallbackResult}
            revisionId={revision?.id} reason={reason} onReasonChange={value => {
              setReason(value);
              setOperationIds({ en: crypto.randomUUID(), fr: crypto.randomUUID() });
            }} />
        } />
    </div>
  </>;
}

export default function PolicyBrief({ loaderData, actionData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} level="h2" />;
  // A redirect from the authored-brief entry is a Response, not action data.
  const fallbackResult = actionData && 'state' in actionData && actionData.state !== 'skeleton' ? actionData : undefined;
  return <BriefEditor key={JSON.stringify([loaderData.workspaceId, loaderData.file.id, loaderData.revision?.id ?? null])}
    {...loaderData} fallbackResult={fallbackResult} />;
}
