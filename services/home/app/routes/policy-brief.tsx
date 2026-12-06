import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { data, Link, useFetcher, type FetcherWithComponents, type ShouldRevalidateFunctionArgs } from 'react-router';
import { truncate } from '@chester-hill-solutions/corpus';
import { RequestInputError } from '../../../../src/http';
import { assemblePolicyBrief, briefChecksCopy, briefCheckTime, policyBriefCheckKey, policyBriefFingerprint,
  policyBriefSourceKey, briefSkeletonMaxSections, type BriefSkeleton } from '../../../../src/web/policy-brief';
import { createPolicyFiles, PolicyFileError } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { createSavedPolicyBriefs, savePolicyBriefInput, type SavePolicyBriefInput } from '../../../../src/web/policy-saved-briefs.server';
import { isCompletedProvisionCheck } from '../../../../src/web/policy-watch';
import { WorkspaceAccessError } from '../../../../src/web/workspace-access.server';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { appEnv, type AppEnv } from '../env.server';
import { FeatureDenied } from '../feature-denial';
import { featureDenial, featureMiddleware, featureState, requireFeature, workspaceGate } from '../middleware.server';
import { briefContentCopy, PolicyBriefBody } from '../policy-brief-body';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyBriefHref, policyFileHref, savedBriefHref } from '../workspace-copy';
import { workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspaceForm, readWorkspacePolicyFile, workspaceReadError, workspaceRequest } from '../workspace.server';
import type { Route } from './+types/policy-brief';

export const middleware: Route.MiddlewareFunction[] = [featureMiddleware('workspace.brief')];

// Phase 0 ships the cited-source foundation. Framing and synthesis (policy question,
// prepared by/date, purpose, argument) belong to the next brief slice.
const copy = {
  en: { heading: 'Prepare brief', metaTitle: 'Prepare brief', description: 'Sources and notes for this policy file',
    notes: 'Shared notes', preview: 'Brief preview',
    notReady: 'Can’t save this brief yet.',
    blocked: 'Save a source to prepare a brief.',
    noSources: 'Save a source to this policy file before saving or copying the brief.',
    findProvision: 'Find a provision', backToFile: 'Back to policy file',
    lookupUnavailable: 'Provision lookup is unavailable in this workspace.',
    selectSource: 'Select at least one source to save or copy the brief.',
    selectGazette: 'Select a saved Gazette observation to save or copy the brief.',
    copy: 'Copy brief', copied: 'Brief copied.', manual: 'Clipboard unavailable. Select and copy the plain text below.',
    plainText: 'Brief text', gazette: 'Gazette observations',
    save: 'Save brief', saving: 'Saving…', saved: 'Brief saved.', savedAction: 'Saved', open: 'View saved brief',
    audience: 'People with access to this policy file can read saved briefs.',
    stale: 'The brief inputs changed. Review the preview, then save again.',
    invalid: 'Can’t save this brief yet. Review the selected sources and try again.', forbidden: 'Your role can read saved briefs.',
    unavailable: 'Couldn’t save the brief. Your selections are still here. Try again.',
    skeletonTitle: 'Brief skeleton',
    skeletonHint: 'AI proposes headings and cited evidence bullets from your selection. Edit or remove anything; nothing is saved until you save the brief.',
    draftSkeleton: 'Draft skeleton', drafting: 'Drafting…',
    skeletonAi: 'AI-proposed skeleton — check every bullet against its source.',
    skeletonGrouped: 'Grouped skeleton — AI was unavailable, so sources and notes are grouped without generated text.',
    skeletonLocked: 'AI skeleton is available on paid plans.',
    addSection: 'Add section', clearSkeleton: 'Clear skeleton', removeSection: 'Remove section', removeBullet: 'Remove bullet',
    sectionHeading: 'Heading',
    skeletonFailed: 'Couldn’t draft a skeleton. Your selection is unchanged — try again.' },
  fr: { heading: 'Préparer une note de breffage', metaTitle: 'Préparer une note de breffage', description: 'Sources et notes pour ce dossier',
    notes: 'Notes partagées', preview: 'Aperçu de la note de breffage',
    notReady: 'Impossible d’enregistrer cette note de breffage pour le moment.',
    blocked: 'Enregistrez une source pour préparer une note de breffage.',
    noSources: 'Enregistrez une source dans ce dossier avant d’enregistrer ou de copier la note de breffage.',
    findProvision: 'Rechercher une disposition', backToFile: 'Retour au dossier',
    lookupUnavailable: 'La recherche de dispositions est indisponible dans cet espace de travail.',
    selectSource: 'Sélectionnez au moins une source pour enregistrer ou copier la note de breffage.',
    selectGazette: 'Sélectionnez une observation enregistrée de la Gazette pour enregistrer ou copier la note de breffage.',
    copy: 'Copier la note de breffage', copied: 'Note de breffage copiée.', manual: 'Presse-papiers indisponible. Sélectionnez et copiez le texte ci-dessous.',
    plainText: 'Texte de la note de breffage', gazette: 'Observations de la Gazette',
    save: 'Enregistrer la note de breffage', saving: 'Enregistrement…', saved: 'Note de breffage enregistrée.', savedAction: 'Note de breffage enregistrée', open: 'Voir la note de breffage enregistrée',
    audience: 'Les personnes ayant accès à ce dossier peuvent consulter les notes de breffage enregistrées.',
    stale: 'Le contenu de la note de breffage a changé. Vérifiez l’aperçu, puis enregistrez de nouveau.',
    invalid: 'Impossible d’enregistrer cette note de breffage pour le moment. Vérifiez les sources choisies et réessayez.',
    forbidden: 'Votre rôle permet de consulter les notes de breffage enregistrées.',
    unavailable: 'Impossible d’enregistrer la note de breffage. Votre sélection est conservée. Réessayez.',
    skeletonTitle: 'Structure de la note',
    skeletonHint: 'L’IA propose des titres et des points appuyés sur des sources à partir de votre sélection. Modifiez ou retirez tout élément; rien n’est enregistré avant l’enregistrement de la note.',
    draftSkeleton: 'Générer la structure', drafting: 'Génération…',
    skeletonAi: 'Structure proposée par l’IA — vérifiez chaque point par rapport à sa source.',
    skeletonGrouped: 'Structure regroupée — l’IA était indisponible, alors les sources et notes sont regroupées sans texte généré.',
    skeletonLocked: 'La structure IA est offerte dans les forfaits payants.',
    addSection: 'Ajouter une section', clearSkeleton: 'Effacer la structure', removeSection: 'Retirer la section', removeBullet: 'Retirer le point',
    sectionHeading: 'Titre',
    skeletonFailed: 'Impossible de générer la structure. Votre sélection est inchangée — réessayez.' },
};

type SaveBriefResult = { state: 'saved'; operationId: string; briefId: string }
  | { state: 'invalid' | 'stale' | 'forbidden' | 'unavailable'; operationId?: string };

type SkeletonActionResult = { state: 'skeleton'; skeleton: BriefSkeleton; mode: 'ai' | 'deterministic' }
  | { state: 'invalid' | 'forbidden' | 'unavailable' };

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

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const denied = featureDenial(context, 'workspace.brief');
  if (denied) return data({ denied, workspaceId: params.workspaceId }, { headers: workspaceGate(context).headers });
  const env = context.get(appEnv);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(env, request, url, params);
  if (!record.workspace.canWritePolicy) throw new Response(null, { status: 403, headers });
  try {
    const actor = { userId, workspaceId: record.workspace.id, fileId: record.file.id };
    const [gazette, { watches }] = await Promise.all([
      createPolicyGazette(database).references(actor), createPolicyFiles(database).readWatches(actor),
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
      <h2 id="brief-preview-title">{t.preview}</h2>
      <div className="policy-brief-controls">
        <Button type={saved ? 'button' : 'submit'} size="lg" variant={saved ? 'secondary' : 'default'} isDisabled={!canCopy}
          aria-disabled={Boolean(saved) || pending}
          aria-describedby={canCopy ? 'brief-save-audience' : 'brief-copy-readiness'}>{pending ? t.saving : saved ? t.savedAction : t.save}</Button>
        <Button type="button" size="lg" variant="outline" onPress={onCopy} isDisabled={!canCopy}
          aria-describedby={canCopy ? undefined : 'brief-copy-readiness'}>{t.copy}</Button>
      </div>
    </div>
    {canCopy && <p id="brief-save-audience" className="muted">{t.audience}</p>}
    <p className="policy-brief-save-feedback" role="status">{pending ? '' : feedback}</p>
    {saved && <div className="policy-file-actions">
      <Link to={localeHref(savedBriefHref(workspaceId, fileId, saved.briefId), selection.language)}>{t.open}</Link>
    </div>}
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
    <p className="policy-brief-save-feedback" role="status">{copyState === true ? t.copied : copyState === false ? t.manual : ''}</p>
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
  const [selectedSources, setSelectedSources] = useState(() => new Set(sources.map(policyBriefSourceKey)));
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
    sources: [...sources, ...gazette].filter(source => selectedSources.has(policyBriefSourceKey(source))),
    notes: notes.filter(note => selectedNotes.has(note.id)), checks: checks.filter(check => selectedChecks.has(policyBriefCheckKey(check))) });
  const referenceNumbers = new Map(brief.references.map(({ number, source }) => [policyBriefSourceKey(source), number]));
  const selection: SaveSelection = { operationId: operationIds[language], language, sourceKeys: brief.references.map(({ source }) => policyBriefSourceKey(source)),
    noteIds: brief.notes.map(({ note }) => note.id), checkKeys: brief.provisionChecks.map(({ watch }) => policyBriefCheckKey(watch)), skeleton: activeSkeleton.sections.length ? activeSkeleton : undefined };
  const copyState = copyResult?.text === brief.text ? copyResult.ok : undefined;
  const fileHref = localeHref(policyFileHref(workspaceId, file.id), language);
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

  return <section className="workspace-page policy-file" aria-labelledby="brief-title">
    <header className="workspace-file-heading">
      <Link to={fileHref}>{file.title}</Link>
      <h1 id="brief-title">{t.heading}</h1>
      <p className="workspace-surface-description">{t.description}</p>
      {hasChoices && <a className="policy-add-evidence" href="#brief-preview">{t.preview}</a>}
    </header>
    <div className={hasChoices ? 'policy-brief-grid' : 'policy-brief-empty'}>
      {hasChoices && <div>
        {sources.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{bodyCopy.sources}</legend>
          {sources.map(source => <Selection key={policyBriefSourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(policyBriefSourceKey(source))} onChange={checked => choose(setSelectedSources, policyBriefSourceKey(source), checked)}>
            <small>{bodyCopy[source.language]}</small>
          </Selection>)}
        </fieldset>}
        {gazette.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.gazette}</legend>
          {gazette.map(source => <Selection key={policyBriefSourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(policyBriefSourceKey(source))} onChange={checked => choose(setSelectedSources, policyBriefSourceKey(source), checked)}>
            <small>{bodyCopy[source.language]}</small>
          </Selection>)}
        </fieldset>}
        {checks.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{checkCopy.heading}</legend>
          {checks.map(check => <Selection key={policyBriefCheckKey(check)} label={check.citation} lang={check.language}
            checked={selectedChecks.has(policyBriefCheckKey(check))} onChange={checked => choose(setSelectedChecks, policyBriefCheckKey(check), checked)}>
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
  </section>;
}

export default function PolicyBrief({ loaderData, actionData }: Route.ComponentProps) {
  const language = useAppLanguage();
  if (loaderData.denied) return <FeatureDenied decision={loaderData.denied} title={copy[language].metaTitle} language={language} />;
  return <BriefEditor key={JSON.stringify([loaderData.workspaceId, loaderData.file.id])} {...loaderData} fallbackResult={actionData?.state === 'skeleton' ? undefined : actionData} />;
}
