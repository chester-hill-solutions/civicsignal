import { useState, type ReactNode } from 'react';
import { data, Link } from 'react-router';
import { truncate } from '@chester-hill-solutions/corpus';
import { assemblePolicyBrief, briefChecksCopy, briefCheckTime, gazetteBriefMetadata, type BriefReferenceSource } from '../../../../src/web/policy-brief';
import { createPolicyFiles } from '../../../../src/web/policy-files.server';
import { createPolicyGazette } from '../../../../src/web/policy-gazette.server';
import { isCompletedProvisionCheck, type CompletedProvisionCheck } from '../../../../src/web/policy-watch';
import { Button } from '../../components/ui/button';
import { Textarea } from '../../components/ui/textarea';
import { appEnv } from '../env.server';
import { localeHref, useAppLanguage } from '../root';
import { policyFileHref } from '../workspace-copy';
import { workspaceStatuteLookup } from '../workspace-statute.server';
import { readWorkspacePolicyFile, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-brief';

const copy = {
  en: { heading: 'Prepare brief', sources: 'Sources', notes: 'Shared notes', preview: 'Brief preview', analysis: 'Staff analysis', reference: 'Source',
    noSources: 'Save a source to this policy file before copying the brief.',
    findProvision: 'Find a provision', backToFile: 'Back to policy file',
    lookupUnavailable: 'Provision lookup is unavailable in this workspace.',
    selectSource: 'Select at least one source to copy the brief.',
    selectGazette: 'Select a saved Gazette observation to copy the brief.', former: 'Former user',
    copy: 'Copy brief', copied: 'Brief copied.', manual: 'Clipboard unavailable. Select and copy the plain text below.',
    plainText: 'Brief text', en: 'English source', fr: 'French source', gazette: 'Gazette observations' },
  fr: { heading: 'Préparer une note de breffage', sources: 'Sources', notes: 'Notes partagées', preview: 'Aperçu de la note', analysis: 'Analyse du personnel', reference: 'Source',
    noSources: 'Enregistrez une source dans ce dossier avant de copier la note.',
    findProvision: 'Rechercher une disposition', backToFile: 'Retour au dossier',
    lookupUnavailable: 'La recherche de dispositions est indisponible dans cet espace de travail.',
    selectSource: 'Sélectionnez au moins une source pour copier la note.',
    selectGazette: 'Sélectionnez une observation enregistrée de la Gazette pour copier la note.', former: 'Ancien compte',
    copy: 'Copier la note', copied: 'Note copiée.', manual: 'Presse-papiers indisponible. Sélectionnez et copiez le texte ci-dessous.',
    plainText: 'Texte de la note', en: 'Source en anglais', fr: 'Source en français', gazette: 'Observations de la Gazette' },
};

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const env = context.get(appEnv);
  const { record, headers, database, userId } = await readWorkspacePolicyFile(env, request, url, params);
  if (!record.workspace.canWritePolicy) throw new Response(null, { status: 403, headers });
  try {
    const actor = { userId, workspaceId: record.workspace.id, fileId: record.file.id };
    const [gazette, { watches }] = await Promise.all([
      createPolicyGazette(database).references(actor), createPolicyFiles(database).readWatches(actor),
    ]);
    return data({ workspaceId: actor.workspaceId, file: record.file, sources: record.evidence, notes: record.notes,
      gazette, checks: watches.filter(isCompletedProvisionCheck),
      lookupAvailable: Boolean(workspaceStatuteLookup(env, actor.workspaceId)) }, { headers });
  } catch (error) {
    return workspaceReadError(error, headers);
  }
}

export function headers({ loaderHeaders }: Route.HeadersArgs) { return loaderHeaders; }

export function meta() { return [{ title: 'Prepare brief · CivicSignal' }]; }

function Selection({ label, lang, checked, onChange, children }: {
  label: string; lang?: string; checked: boolean; onChange: (checked: boolean) => void; children: ReactNode;
}) {
  return <label className="policy-brief-choice">
    <input type="checkbox" checked={checked} onChange={event => onChange(event.currentTarget.checked)} />
    <span><strong lang={lang}>{label}</strong>{children}</span>
  </label>;
}

type BriefData = Route.ComponentProps['loaderData'];
type SourceKind = 'statute' | 'gazette' | 'empty';
const sourceKey = (source: BriefReferenceSource) => JSON.stringify([!!source.gazette, source.sourceId, source.language]);
const checkKey = (check: CompletedProvisionCheck) => JSON.stringify([check.id, check.lastCheck.checkedAt]);

function BriefPreview({ brief, title, language, fileHref, sourceKind, lookupAvailable, copyState, onCopy }: {
  brief: ReturnType<typeof assemblePolicyBrief>; title: string; language: keyof typeof copy; fileHref: string;
  sourceKind: SourceKind; lookupAvailable: boolean; copyState: boolean | undefined; onCopy: () => Promise<void>;
}) {
  const t = copy[language];
  const checkCopy = briefChecksCopy[language];
  const canCopy = brief.references.length > 0;
  const instruction = { statute: t.selectSource, gazette: t.selectGazette, empty: t.noSources }[sourceKind];
  return <section id="brief-preview" className="workspace-section policy-brief-preview" aria-labelledby="brief-preview-title" tabIndex={-1}>
    <div className="policy-brief-preview-head">
      <h2 id="brief-preview-title">{t.preview}</h2>
      <Button type="button" size="touch" onPress={onCopy} isDisabled={!canCopy}
        aria-describedby={canCopy ? undefined : 'brief-copy-readiness'}>{t.copy}</Button>
    </div>
    {!canCopy && <p id="brief-copy-readiness" className="muted">
      {instruction}
      {sourceKind === 'empty' && !lookupAvailable && <> {t.lookupUnavailable}</>}
    </p>}
    {sourceKind === 'empty' && <div className="policy-file-actions">
      <Link to={lookupAvailable ? `${fileHref}#find-provision` : fileHref}>{lookupAvailable ? t.findProvision : t.backToFile}</Link>
    </div>}
    <h3>{title}</h3>
    {brief.notes.map(({ note, reference }) => <article key={note.id} className="policy-brief-note">
      <p className="muted">{note.author ?? t.former} · {reference === null ? t.analysis
        : <a href={`#brief-source-${reference}`} aria-label={`${t.reference} ${reference}`}>[{reference}]</a>}</p>
      <p className="policy-note-body">{note.body}</p>
    </article>)}
    {canCopy && <div className="policy-brief-references">
      <h4>{t.sources}</h4>
      <ol>{brief.references.map(({ number, source }) => <li key={sourceKey(source)} id={`brief-source-${number}`}>
        <a lang={source.language} href={source.sourceUrl}>{source.citation}</a> <span className="muted">· {t[source.language]}</span>
        {source.gazette && <p className="muted">{gazetteBriefMetadata(source.gazette, language)}</p>}
      </li>)}</ol>
    </div>}
    {brief.provisionChecks.length > 0 && <div className="policy-brief-checks">
      <h4>{checkCopy.heading}</h4>
      {brief.provisionChecks.map(({ watch, details, events, empty }) => <div key={checkKey(watch)}>
        <h5><a lang={watch.language} href={watch.sourceUrl}>{watch.citation}</a></h5>
        <ul className="policy-brief-check-details">{details.map(detail => <li key={detail}>{detail}</li>)}</ul>
        {empty ? <p>{empty}</p> : <ul className="watch-events">{events.map(event => <li key={event.id}>
          <strong>{event.kind}</strong>
          <p>{event.dates}</p>
          {event.sourceUrl && <a href={event.sourceUrl}>{checkCopy.open}</a>}
        </li>)}</ul>}
      </div>)}
      <p className="muted">{checkCopy.coverage}</p>
    </div>}
    <p role="status">{copyState === true ? t.copied : copyState === false ? t.manual : ''}</p>
    {copyState === false && <label>{t.plainText}<Textarea rows={8} readOnly value={brief.text} /></label>}
  </section>;
}

function BriefEditor({ workspaceId, file, sources, notes, gazette, checks, lookupAvailable }: BriefData) {
  const language = useAppLanguage();
  const t = copy[language];
  const checkCopy = briefChecksCopy[language];
  const [selectedSources, setSelectedSources] = useState(() => new Set(sources.map(sourceKey)));
  const [selectedNotes, setSelectedNotes] = useState<Set<string>>(() => new Set());
  const [selectedChecks, setSelectedChecks] = useState<Set<string>>(() => new Set());
  const [copyResult, setCopyResult] = useState<{ text: string; ok: boolean } | null>(null);
  const brief = assemblePolicyBrief({ title: file.title, language,
    sources: [...sources, ...gazette].filter(source => selectedSources.has(sourceKey(source))),
    notes: notes.filter(note => selectedNotes.has(note.id)), checks: checks.filter(check => selectedChecks.has(checkKey(check))) });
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
    setCopyResult(null);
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
      {hasChoices && <a className="policy-add-evidence" href="#brief-preview">{t.preview}</a>}
    </header>
    <div className={hasChoices ? 'policy-brief-grid' : 'policy-brief-empty'}>
      {hasChoices && <div>
        {sources.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.sources}</legend>
          {sources.map(source => <Selection key={sourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(sourceKey(source))} onChange={checked => choose(setSelectedSources, sourceKey(source), checked)}>
            <small>{t[source.language]}</small>
          </Selection>)}
        </fieldset>}
        {gazette.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.gazette}</legend>
          {gazette.map(source => <Selection key={sourceKey(source)} label={source.citation} lang={source.language}
            checked={selectedSources.has(sourceKey(source))} onChange={checked => choose(setSelectedSources, sourceKey(source), checked)}>
            <small>{t[source.language]}</small>
          </Selection>)}
        </fieldset>}
        {checks.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{checkCopy.heading}</legend>
          {checks.map(check => <Selection key={checkKey(check)} label={check.citation} lang={check.language}
            checked={selectedChecks.has(checkKey(check))} onChange={checked => choose(setSelectedChecks, checkKey(check), checked)}>
            <small>{checkCopy.latest} · <time dateTime={check.lastCheck.checkedAt}>{briefCheckTime(check.lastCheck.checkedAt, language)}</time></small>
          </Selection>)}
        </fieldset>}
        {notes.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.notes}</legend>
          {notes.map(note => <Selection key={note.id} label={note.author ?? t.former} checked={selectedNotes.has(note.id)}
            onChange={checked => choose(setSelectedNotes, note.id, checked)}><small>{truncate(note.body, 220)}</small></Selection>)}
        </fieldset>}
      </div>}
      <BriefPreview brief={brief} title={file.title} language={language} fileHref={fileHref} sourceKind={sourceKind}
        lookupAvailable={lookupAvailable} copyState={copyState} onCopy={copyBrief} />
    </div>
  </section>;
}

export default function PolicyBrief({ loaderData }: Route.ComponentProps) {
  return <BriefEditor key={JSON.stringify([loaderData.workspaceId, loaderData.file.id])} {...loaderData} />;
}
