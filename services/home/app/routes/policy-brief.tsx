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
import { readWorkspacePolicyFile, workspaceReadError } from '../workspace.server';
import type { Route } from './+types/policy-brief';

const copy = {
  en: { heading: 'Prepare brief', sources: 'Sources', notes: 'Shared notes', preview: 'Brief preview', analysis: 'Staff analysis', reference: 'Source',
    noNotes: 'No shared notes in this file.', noSources: 'Save a source to this policy file to start a brief.', noStatutes: 'No saved statutory sources.',
    selectSource: 'Select at least one source to copy the brief.', former: 'Former user',
    copy: 'Copy brief', copied: 'Brief copied.', manual: 'Clipboard unavailable. Select and copy the plain text below.',
    plainText: 'Brief text', en: 'English source', fr: 'French source', gazette: 'Gazette observations' },
  fr: { heading: 'Préparer une note de breffage', sources: 'Sources', notes: 'Notes partagées', preview: 'Aperçu de la note', analysis: 'Analyse du personnel', reference: 'Source',
    noNotes: 'Aucune note partagée dans ce dossier.', noSources: 'Enregistrez une source dans ce dossier pour commencer.', noStatutes: 'Aucune disposition enregistrée.',
    selectSource: 'Sélectionnez au moins une source pour copier la note.', former: 'Ancien compte',
    copy: 'Copier la note', copied: 'Note copiée.', manual: 'Presse-papiers indisponible. Sélectionnez et copiez le texte ci-dessous.',
    plainText: 'Texte de la note', en: 'Source en anglais', fr: 'Source en français', gazette: 'Observations de la Gazette' },
};

export async function loader({ context, request, url, params }: Route.LoaderArgs) {
  const { record, headers, database, userId } = await readWorkspacePolicyFile(context.get(appEnv), request, url, params);
  if (!record.workspace.canWritePolicy) throw new Response(null, { status: 403, headers });
  try {
    const actor = { userId, workspaceId: record.workspace.id, fileId: record.file.id };
    const [gazette, { watches }] = await Promise.all([
      createPolicyGazette(database).references(actor), createPolicyFiles(database).readWatches(actor),
    ]);
    return data({ workspaceId: actor.workspaceId, file: record.file, sources: record.evidence, notes: record.notes,
      gazette, checks: watches.filter(isCompletedProvisionCheck) }, { headers });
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
const sourceKey = (source: BriefReferenceSource) => JSON.stringify([!!source.gazette, source.sourceId, source.language]);
const checkKey = (check: CompletedProvisionCheck) => JSON.stringify([check.id, check.lastCheck.checkedAt]);

function BriefEditor({ workspaceId, file, sources, notes, gazette, checks }: BriefData) {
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
      <Link to={localeHref(policyFileHref(workspaceId, file.id), language)}>{file.title}</Link>
      <h1 id="brief-title">{t.heading}</h1>
      <a className="policy-add-evidence" href="#brief-preview">{t.preview}</a>
    </header>
    <div className="policy-brief-grid">
      <div>
        <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.sources}</legend>
          {sources.length ? sources.map(source => <Selection key={sourceKey(source)} label={source.citation}
            checked={selectedSources.has(sourceKey(source))} onChange={checked => choose(setSelectedSources, sourceKey(source), checked)}>
            <small>{t[source.language]}</small>
          </Selection>) : <p className="muted">{gazette.length ? t.noStatutes : t.noSources}</p>}
        </fieldset>
        {gazette.length > 0 && <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.gazette}</legend>
          {gazette.map(source => <Selection key={sourceKey(source)} label={source.citation}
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
        <fieldset className="workspace-section policy-brief-picks">
          <legend>{t.notes}</legend>
          {notes.length ? notes.map(note => <Selection key={note.id} label={note.author ?? t.former} checked={selectedNotes.has(note.id)}
            onChange={checked => choose(setSelectedNotes, note.id, checked)}><small>{truncate(note.body, 220)}</small></Selection>) : <p className="muted">{t.noNotes}</p>}
        </fieldset>
      </div>
      <section id="brief-preview" className="workspace-section policy-brief-preview" aria-labelledby="brief-preview-title" tabIndex={-1}>
        <div className="policy-brief-preview-head">
          <h2 id="brief-preview-title">{t.preview}</h2>
          <Button type="button" size="touch" onPress={copyBrief} isDisabled={brief.references.length === 0}>{t.copy}</Button>
        </div>
        <h3>{file.title}</h3>
        {brief.notes.map(({ note, reference }) => <article key={note.id} className="policy-brief-note">
          <p className="muted">{note.author ?? t.former} · {reference === null ? t.analysis
            : <a href={`#brief-source-${reference}`} aria-label={`${t.reference} ${reference}`}>[{reference}]</a>}</p>
          <p className="policy-note-body">{note.body}</p>
        </article>)}
        {brief.references.length ? <div className="policy-brief-references">
          <h4>{t.sources}</h4>
          <ol>{brief.references.map(({ number, source }) => <li key={sourceKey(source)} id={`brief-source-${number}`}>
            <a lang={source.language} href={source.sourceUrl}>{source.citation}</a> <span className="muted">· {t[source.language]}</span>
            {source.gazette && <p className="muted">{gazetteBriefMetadata(source.gazette, language)}</p>}
          </li>)}</ol>
        </div> : <p className="muted">{t.selectSource}</p>}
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
      </section>
    </div>
  </section>;
}

export default function PolicyBrief({ loaderData }: Route.ComponentProps) {
  return <BriefEditor key={JSON.stringify([loaderData.workspaceId, loaderData.file.id])} {...loaderData} />;
}
