import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { data, Link, redirect, useFetcher, type FetcherWithComponents, type ShouldRevalidateFunctionArgs } from 'react-router';
import { truncate } from '@chester-hill-solutions/corpus';
import { RequestInputError } from '../../../../src/http';
import { briefCheckKey, briefSourceKey, numberBriefCitations } from '../../../../src/web/brief-citation';
import { assemblePolicyBrief, briefChecksCopy, briefCheckTime, policyBriefFingerprint,
  briefSkeletonMaxSections, type BriefSkeleton } from '../../../../src/web/policy-brief';
import { createPolicyBriefs, createPolicyBriefInput } from '../../../../src/web/policy-briefs.server';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createSavedPolicyBriefs, savePolicyBriefInput, type SavePolicyBriefInput } from '../../../../src/web/policy-saved-briefs.server';
import { isCompletedProvisionCheck } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, resolvedWorkspace, workspaceGate } from '../middleware.server';
import { briefContentCopy, PolicyBriefBody } from '../policy-brief-body';
import { policyBriefCopy as copy, type PolicyBriefCopy } from '../policy-brief-copy';
import { briefEditorDocumentForSave } from '../brief-editor-state';
import { seedBriefDocument } from '../brief-seed';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { briefEditorHref, policyBriefHref, policyFileHref, savedBriefHref } from '../workspace-paths';
import { workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspaceForm, readWorkspacePolicyFile, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-brief';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

// Phase 0 ships the cited-source foundation. Framing and synthesis (policy question,
// prepared by/date, purpose, argument) belong to the next brief slice.

type SaveBriefResult = { state: 'saved'; operationId: string; briefId: string }
  | { state: 'invalid' | 'stale' | 'forbidden' | 'unavailable'; operationId?: string };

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

export async function loader({ context, url, params }: Route.LoaderArgs) {
  const gate = workspaceGate(context);
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: gate.workspaceId }, { headers: gate.headers });
  const env = context.get(appEnv);
  const resolved = resolvedWorkspace(gate);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(
    { database: gate.database, userId: gate.userId, headers: gate.headers }, params, resolved);
  if (!record.workspace.canWritePolicy) throw new Response(null, { status: 403, headers });
  try {
    const actor = { userId, workspaceId: record.workspace.id, fileId: record.file.id };
    const [gazette, { watches }] = await Promise.all([
      createPolicyGazette(database).references(actor), createPolicyFiles(database).readWatches(actor, resolved),
    ]);
    const initial = assemblePolicyBrief({ title: record.file.title, language: languageFromParams(url.searchParams),
      sources: record.evidence, notes: [] });
    return data({ workspaceId: actor.workspaceId, file: record.file, sources: record.evidence, notes: record.notes,
      gazette, checks: watches.filter(isCompletedProvisionCheck),
      operationIds: { en: crypto.randomUUID(), fr: crypto.randomUUID() }, initialFingerprint: await policyBriefFingerprint(initial.text),
      lookupAvailable: Boolean(workspaceStatuteLookup(env, actor.workspaceId)),
      briefAiAllowed: featureState(context, 'workspace.brief_ai').allowed, denied: null }, { headers });
  } catch (error) {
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
  const { user, database, headers } = await workspaceRequest(env, request, url);
  const actor = { ...params, userId: user.id };
  const form = await readWorkspaceForm(request);
  if (form.get('intent') === 'start-authored') return startAuthoredAction({ database, actor, form, headers });
  if (form.get('intent') === 'skeleton') return skeletonAction({ context, env, database, actor, form, headers });
  let operationId: string | undefined;
  try {
    await createPolicyFiles(database).requireLookupAccess(actor);
    const parsed = savePolicyBriefInput.safeParse(parseSelection(form));
    if (!parsed.success) return data<SaveBriefResult>({ state: 'invalid' }, { status: 400, headers });
    operationId = parsed.data.operationId;
    const { id } = await createSavedPolicyBriefs(database).save({ ...actor, ...parsed.data });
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
type SourceKind = 'statute' | 'gazette' | 'empty';
type SaveSelection = Omit<SavePolicyBriefInput, 'expectedFingerprint'>;

function BriefSaveStatus({ pending, feedback }: { pending: boolean; feedback?: string }) {
  if (pending || !feedback) return null;
  return <p className="policy-brief-save-feedback" role="status">{feedback}</p>;
}

function BriefSaveControls({ canCopy, selection, initialFingerprint, text, workspaceId, fileId, fallbackResult, onCopy }: {
  canCopy: boolean; selection: SaveSelection; initialFingerprint: string; text: string; workspaceId: string; fileId: string;
  fallbackResult: SaveBriefResult | undefined; onCopy: () => Promise<void>;
}) {
  const t = copy[selection.language];
  const fetcher = useFetcher<SaveBriefResult>();
  const submitting = useRef(false);
  const [digesting, setDigesting] = useState(false);
  const [localFailure, setLocalFailure] = useState<string | null>(null);
  const destination = localeHref(policyBriefHref(workspaceId, fileId), selection.language);
  const response = fetcher.data ?? fallbackResult;
  const result = response && (!response.operationId || response.operationId === selection.operationId) ? response : undefined;
  const saved = result?.state === 'saved' ? result : null;
  const pending = digesting || fetcher.state !== 'idle';
  const feedback = localFailure === selection.operationId ? t.unavailable : result && t[result.state];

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
    <div className="policy-brief-preview-head">
      <h3 id="brief-preview-title">{t.preview}</h3>
      <div className="policy-brief-controls">
        <Button type={saved ? 'button' : 'submit'} size="lg" variant={saved ? 'secondary' : 'default'} isDisabled={!canCopy}
          aria-disabled={Boolean(saved) || pending}
          aria-describedby={canCopy ? 'brief-save-audience' : 'brief-copy-readiness'}>{pending ? t.saving : saved ? t.savedAction : t.save}</Button>
        <Button type="button" size="lg" variant="outline" onPress={onCopy} isDisabled={!canCopy}
          aria-describedby={canCopy ? undefined : 'brief-copy-readiness'}>{t.copy}</Button>
      </div>
    </div>
    {canCopy && <p id="brief-save-audience" className="muted">{t.audience}</p>}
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
      <Button type="submit" size="touch" variant="outline" isDisabled={pending || document === null}>
        {pending ? t.startingAuthored : t.startAuthored}</Button>
    </div>
    <p className="muted">{t.authoredHint}</p>
    {failed && <p className="muted" role="alert">{t.authoredFailed}</p>}
  </fetcher.Form>;
}

function BriefPreview({ brief, title, language, fileHref, sourceKind, lookupAvailable, copyState, controls }: {
  brief: ReturnType<typeof assemblePolicyBrief>; title: string; language: keyof typeof copy; fileHref: string;
  sourceKind: SourceKind; lookupAvailable: boolean; copyState: boolean | undefined; controls: ReactNode;
}) {
  const t = copy[language];
  const canCopy = brief.references.length > 0;
  const instruction = { statute: t.selectSource, gazette: t.selectGazette, empty: t.noSources }[sourceKind];
  return <section id="brief-preview" className="workspace-section policy-brief-preview" aria-labelledby="brief-preview-title" tabIndex={-1}>
    {canCopy ? controls : <div id="brief-copy-readiness" className="workspace-notice" role="status">
      <p>{sourceKind === 'empty' ? t.blocked : t.selectSource}</p>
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

function SkeletonPanel({ t, language, allowed, sourceKeys, noteIds, referenceNumbers, sections, activeCount, mode, drafting, failed, fetcher, onDraftSubmit, onUpdateSection, onUpdateSkeleton, workspaceId, fileId }: {
  t: typeof copy.en; language: 'en' | 'fr'; allowed: boolean; sourceKeys: string[]; noteIds: string[];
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
    {allowed ? <>
      <p className="muted">{t.skeletonHint}</p>
      <fetcher.Form method="post" action={localeHref(policyBriefHref(workspaceId, fileId), language)} onSubmit={onDraftSubmit}>
        <input type="hidden" name="intent" value="skeleton" />
        <input type="hidden" name="language" value={language} />
        <input type="hidden" name="sourceKeys" value={JSON.stringify(sourceKeys)} />
        <input type="hidden" name="noteIds" value={JSON.stringify(noteIds)} />
        <Button type="submit" size="sm" variant="outline" isDisabled={sourceKeys.length === 0 || drafting}>
          {drafting ? t.drafting : t.draftSkeleton}</Button>
      </fetcher.Form>
      {failed && <p className="muted" role="status">{t.skeletonFailed}</p>}
      {activeCount > 0 && <p className="muted">{mode === 'ai' ? t.skeletonAi : t.skeletonGrouped}</p>}
      {sections.map((section, sectionIndex) => <div key={sectionIndex} className="policy-brief-skeleton-section">
        <label>{t.sectionHeading}{' '}
          <input value={section.heading} onChange={event => onUpdateSection(sectionIndex, { heading: event.currentTarget.value })} />
        </label>
        {section.bullets.length > 0 && <ul>{section.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>
          <span>{bullet.text}{bullet.sourceKey && referenceNumbers.get(bullet.sourceKey)
            ? <span className="muted"> [{referenceNumbers.get(bullet.sourceKey)}]</span> : null}</span>{' '}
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

function BriefEditor({ workspaceId, file, sources, notes, gazette, checks, lookupAvailable, briefAiAllowed, initialFingerprint,
  operationIds: initialOperationIds, fallbackResult }: BriefData & { fallbackResult: SaveBriefResult | undefined }) {
  const language = useAppLanguage();
  const t = copy[language];
  const bodyCopy = briefContentCopy[language];
  const checkCopy = briefChecksCopy[language];
  const [operationIds, setOperationIds] = useState(() => fallbackResult?.operationId
    ? { ...initialOperationIds, [language]: fallbackResult.operationId } : initialOperationIds);
  const [selectedSources, setSelectedSources] = useState(() => new Set(sources.map(briefSourceKey)));
  const [selectedNotes, setSelectedNotes] = useState<Set<string>>(() => new Set());
  const [selectedChecks, setSelectedChecks] = useState<Set<string>>(() => new Set());
  const [skeletons, setSkeletons] = useState<Record<'en' | 'fr', BriefSkeleton>>({ en: { sections: [] }, fr: { sections: [] } });
  const [skeletonModes, setSkeletonModes] = useState<Record<'en' | 'fr', 'ai' | 'deterministic' | null>>({ en: null, fr: null });
  const [skeletonLanguage, setSkeletonLanguage] = useState<'en' | 'fr'>(language);
  const skeletonFetcher = useFetcher<SkeletonActionResult>();
  useEffect(() => {
    const result = skeletonFetcher.data;
    if (result?.state === 'skeleton') {
      setSkeletons(current => ({ ...current, [skeletonLanguage]: result.skeleton }));
      setSkeletonModes(current => ({ ...current, [skeletonLanguage]: result.mode }));
    }
  }, [skeletonFetcher.data, skeletonLanguage]);
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean } | null>(null);
  const activeSkeleton = pruneSkeleton(skeletons[language], selectedSources);
  const brief = assemblePolicyBrief({ title: file.title, language, skeleton: activeSkeleton,
    sources: [...sources, ...gazette].filter(source => selectedSources.has(briefSourceKey(source))),
    notes: notes.filter(note => selectedNotes.has(note.id)), checks: checks.filter(check => selectedChecks.has(briefCheckKey(check))) });
  const referenceNumbers = numberBriefCitations(brief.references.map(({ source }) => briefSourceKey(source)));
  const selection: SaveSelection = { operationId: operationIds[language], language, sourceKeys: brief.references.map(({ source }) => briefSourceKey(source)),
    noteIds: brief.notes.map(({ note }) => note.id), checkKeys: brief.provisionChecks.map(({ watch }) => briefCheckKey(watch)), skeleton: activeSkeleton.sections.length ? activeSkeleton : undefined };
  const copyState = copyResult?.text === brief.text ? copyResult.ok : undefined;
  const fileHref = localeHref(policyFileHref(workspaceId, file.id), language);
  const briefTitle = file.title.slice(0, 160);
  const seed = seedBriefDocument({ title: briefTitle, skeleton: activeSkeleton,
    references: brief.references, notes: brief.notes.map(({ note }) => note) });
  const preparedSeed = briefEditorDocumentForSave(seed);
  const sourceKind = sources.length > 0 ? 'statute' : gazette.length > 0 ? 'gazette' : 'empty';
  const hasChoices = sourceKind !== 'empty' || checks.length > 0 || notes.length > 0;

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
    <h2 id="brief-title" className="policy-file-page-title">{t.heading}</h2>
    <p className="workspace-surface-description">{t.description}</p>
    {hasChoices && <a className="policy-add-evidence" href="#brief-preview">{t.preview}</a>}
    <StartAuthoredControls t={t} document={preparedSeed.ok ? JSON.stringify(preparedSeed.document) : null}
      title={briefTitle} language={language} operationId={selection.operationId}
      workspaceId={workspaceId} fileId={file.id} />
    <div className={hasChoices ? 'policy-brief-grid' : 'policy-brief-empty'}>
      {hasChoices && <div>
        {sources.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{bodyCopy.sources}</legend>
          {sources.map(source => <Selection key={briefSourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(briefSourceKey(source))} onChange={checked => choose(setSelectedSources, briefSourceKey(source), checked)}>
            <small>{bodyCopy[source.language]}</small>
          </Selection>)}
        </fieldset>}
        {gazette.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.gazette}</legend>
          {gazette.map(source => <Selection key={briefSourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(briefSourceKey(source))} onChange={checked => choose(setSelectedSources, briefSourceKey(source), checked)}>
            <small>{bodyCopy[source.language]}</small>
          </Selection>)}
        </fieldset>}
        {checks.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{checkCopy.heading}</legend>
          {checks.map(check => <Selection key={briefCheckKey(check)} label={check.citation} lang={check.language}
            checked={selectedChecks.has(briefCheckKey(check))} onChange={checked => choose(setSelectedChecks, briefCheckKey(check), checked)}>
            <small>{checkCopy.latest} · <time dateTime={check.lastCheck.checkedAt}>{briefCheckTime(check.lastCheck.checkedAt, language)}</time></small>
          </Selection>)}
        </fieldset>}
        {notes.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.notes}</legend>
          {notes.map(note => <Selection key={note.id} label={note.author ?? bodyCopy.former} checked={selectedNotes.has(note.id)}
            onChange={checked => choose(setSelectedNotes, note.id, checked)}><small>{truncate(note.body, 220)}</small></Selection>)}
        </fieldset>}
        <SkeletonPanel t={t} language={language} allowed={briefAiAllowed} sourceKeys={selection.sourceKeys} noteIds={selection.noteIds}
          referenceNumbers={referenceNumbers} sections={skeletons[language].sections} activeCount={activeSkeleton.sections.length}
          mode={skeletonModes[language]} drafting={skeletonFetcher.state !== 'idle'}
          failed={Boolean(skeletonFetcher.data && skeletonFetcher.data.state !== 'skeleton')} fetcher={skeletonFetcher}
          onDraftSubmit={() => setSkeletonLanguage(language)} onUpdateSection={updateSection} onUpdateSkeleton={updateSkeleton}
          workspaceId={workspaceId} fileId={file.id} />
      </div>}
      <BriefPreview brief={brief} title={file.title} language={language} fileHref={fileHref} sourceKind={sourceKind}
        lookupAvailable={lookupAvailable} copyState={copyState} controls={
          <BriefSaveControls canCopy={brief.references.length > 0} selection={selection} initialFingerprint={initialFingerprint}
            text={brief.text} workspaceId={workspaceId} fileId={file.id} onCopy={copyBrief} fallbackResult={fallbackResult} />
        } />
    </div>
  </>;
}

export default function PolicyBrief({ loaderData, actionData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} level="h2" />;
  // A redirect from the authored-brief entry is a Response, not action data.
  const fallbackResult = actionData && 'state' in actionData && actionData.state !== 'skeleton' ? actionData : undefined;
  return <BriefEditor key={JSON.stringify([loaderData.workspaceId, loaderData.file.id])} {...loaderData} fallbackResult={fallbackResult} />;
}
