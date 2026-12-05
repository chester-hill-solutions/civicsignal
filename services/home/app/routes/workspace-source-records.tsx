import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Link, useActionData, useFetcher } from 'react-router';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { NativeSelect } from '../../components/ui/native-select';
import { Textarea } from '../../components/ui/textarea';
import { languageFromParams, localeHref, useAppLanguage } from '../root';
import { policyFileHref, workspaceSourceRecordsHref, workspaceSourcesHref } from '../workspace-copy';
import { loadWorkspaceSourceRecords, submitWorkspaceSourceRecords, type WorkspaceSourceRecordsResponse } from '../workspace-source-records.server';
import { citationLabel, workspaceStatuteCopy } from '../workspace-statute-lookup';
import type { Route } from './+types/workspace-source-records';

const copy = {
  en: {
    ...workspaceStatuteCopy.en,
    title: 'Source records', description: 'Look up an exact provision in a federal act or regulation.', savedSources: 'Saved sources',
    gated: 'Provision lookup is unavailable in this workspace.', forbidden: 'Your role can read sources saved in this workspace.',
    titleHint: 'Use the full title in the language of the source.', file: 'Policy file (optional)', chooseFile: 'Lookup only',
    fileHint: 'Choose a file to save the result there after lookup.',
    invalid: 'Check the act or regulation title, section, and source language.', en: 'English source', fr: 'French source', official: 'Open official provision',
    copy: 'Copy citation', copied: 'Citation copied.', copyManual: 'Select and copy the citation below.',
    savedTo: (name: string) => `Saved to ${name}.`,
    saveInvalid: 'This result can no longer be saved. You can open or copy the official citation.',
    saveUnavailable: 'Saving is unavailable right now.', openFile: 'Open policy file',
  },
  fr: {
    ...workspaceStatuteCopy.fr,
    title: 'Documents sources', description: 'Recherchez une disposition précise dans une loi ou un règlement fédéral.', savedSources: 'Sources enregistrées',
    gated: 'La recherche de dispositions est indisponible dans cet espace de travail.', forbidden: 'Votre rôle permet de consulter les sources enregistrées dans cet espace de travail.',
    titleHint: 'Utilisez le titre complet dans la langue de la source.', file: 'Dossier (facultatif)', chooseFile: 'Recherche seule',
    fileHint: 'Choisissez un dossier pour y enregistrer le résultat après la recherche.',
    invalid: 'Vérifiez le titre de la loi ou du règlement, l’article et la langue de la source.',
    en: 'Source en anglais', fr: 'Source en français', official: 'Ouvrir la disposition officielle',
    copy: 'Copier la référence', copied: 'Référence copiée.', copyManual: 'Sélectionnez et copiez la référence ci-dessous.',
    savedTo: (name: string) => `Source enregistrée dans le dossier « ${name} ».`,
    saveInvalid: 'Ce résultat ne peut plus être enregistré. Vous pouvez ouvrir ou copier la référence officielle.',
    saveUnavailable: 'L’enregistrement est temporairement indisponible.', openFile: 'Ouvrir le dossier',
  },
};

type Language = keyof typeof copy;
type FileOption = { id: string; title: string };
type LookupResponse = Extract<WorkspaceSourceRecordsResponse, { kind: 'lookup' }>;
type Found = Extract<LookupResponse['lookup'], { state: 'found' }>;

export function loader(args: Route.LoaderArgs) { return loadWorkspaceSourceRecords(args); }
export function action(args: Route.ActionArgs) { return submitWorkspaceSourceRecords(args); }

export function headers({ loaderHeaders, actionHeaders }: Route.HeadersArgs) {
  return actionHeaders.has('Cache-Control') ? actionHeaders : loaderHeaders;
}

export function meta({ location }: Route.MetaArgs) {
  return [{ title: `${copy[languageFromParams(new URLSearchParams(location.search))].title} · CivicSignal` }];
}

function LookupForm({ fetcher, destination, language, files, selectedFileId }: {
  fetcher: ReturnType<typeof useFetcher<WorkspaceSourceRecordsResponse>>;
  destination: string; language: Language; files: FileOption[]; selectedFileId: string | null;
}) {
  const t = copy[language];
  const busy = fetcher.state !== 'idle';
  return <search>
    <fetcher.Form className="workspace-record-form" method="post" action={destination} aria-labelledby="workspace-records-title" aria-busy={busy || undefined}
      onSubmit={event => { if (busy) event.preventDefault(); }}>
      <input type="hidden" name="intent" value="lookup" />
      <div className="workspace-record-field">
        <label htmlFor="record-act">{t.act}</label>
        <Input id="record-act" name="act" required maxLength={200} size="touch" aria-describedby="record-act-hint" />
        <p id="record-act-hint">{t.titleHint}</p>
      </div>
      <div className="workspace-record-field">
        <label htmlFor="record-section">{t.section}</label>
        <Input id="record-section" name="section" required maxLength={60} size="touch" autoCapitalize="none" spellCheck={false} />
      </div>
      <div className="workspace-record-field">
        <label htmlFor="record-language">{t.language}</label>
        <NativeSelect id="record-language" name="language" defaultValue={language} size="touch">
          <option value="en" lang="en">English</option><option value="fr" lang="fr">Français</option>
        </NativeSelect>
      </div>
      {files.length > 0 && <div className="workspace-record-field">
        <label htmlFor="record-file">{t.file}</label>
        <NativeSelect id="record-file" name="fileId" defaultValue={selectedFileId ?? ''} size="touch" aria-describedby="record-file-hint">
          <option value="">{t.chooseFile}</option>
          {files.map(file => <option value={file.id} key={file.id}>{file.title}</option>)}
        </NativeSelect>
        <p id="record-file-hint">{t.fileHint}</p>
      </div>}
      <div className="workspace-record-submit">
        <p id="record-lookup-cost">{t.charged}</p>
        <Button type="submit" size="touch" aria-disabled={busy || undefined} aria-describedby="record-lookup-cost" data-pending={busy ? 'true' : undefined}>
          {busy ? t.searching : t.search}
        </Button>
      </div>
    </fetcher.Form>
  </search>;
}

function LookupStatus({ result, language }: { result?: WorkspaceSourceRecordsResponse; language: Language }) {
  const t = copy[language];
  const state = result?.kind === 'lookup' ? result.lookup : result?.kind === 'error' ? result : undefined;
  return <p className="workspace-record-status" role="status">
    {state && t[state.state]}
    {state?.state === 'uncertain' && <>
      {state.operationId && <> {t.operation} <code>{state.operationId}</code></>}
      {state.month && <> · {t.month} <code>{state.month}</code></>}
    </>}
  </p>;
}

function SavedNotice({ file, language, workspaceId }: { file: FileOption; language: Language; workspaceId: string }) {
  const t = copy[language];
  return <>
    <p role="status">{t.savedTo(file.title)}</p>
    <Link to={localeHref(policyFileHref(workspaceId, file.id), language)}>{t.openFile}</Link>
  </>;
}

function SaveRecord({ destination, proof, file, language, workspaceId }: {
  destination: string; proof: string; file: FileOption; language: Language; workspaceId: string;
}) {
  const t = copy[language];
  const fetcher = useFetcher<WorkspaceSourceRecordsResponse>();
  const busy = fetcher.state !== 'idle';
  const result = fetcher.data;
  const saved = result?.kind === 'save';
  const error = result?.kind === 'error' && result.state;
  const unavailable = saved || error === 'invalid' || error === 'forbidden';
  return <fetcher.Form method="post" action={destination} aria-busy={busy || undefined}
    onSubmit={event => { if (busy || unavailable) event.preventDefault(); }}>
    <input type="hidden" name="intent" value="save" />
    <input type="hidden" name="fileId" value={file.id} />
    <input type="hidden" name="proof" value={proof} />
    <Button type="submit" size="touch" variant={saved ? 'outline' : 'default'}
      aria-describedby={saved ? undefined : 'record-save-file'} aria-disabled={busy || unavailable || undefined} data-pending={busy ? 'true' : undefined}>
      {busy ? t.saving : saved ? t.saved : t.save}
    </Button>
    {saved ? <SavedNotice file={file} language={language} workspaceId={workspaceId} />
      : <p id="record-save-file" className="workspace-record-meta">{file.title}</p>}
    <p className="workspace-record-status" role="status">
      {error === 'invalid' ? t.saveInvalid : error === 'unavailable' ? t.saveUnavailable : error && t.forbidden}
    </p>
  </fetcher.Form>;
}

function CopyCitation({ value, sourceLanguage, language }: { value: string; sourceLanguage: Language; language: Language }) {
  const t = copy[language];
  const [copied, setCopied] = useState<boolean | null>(null);
  async function copyRecord() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return <div className="workspace-record-copy">
    <Button type="button" variant="outline" size="touch" onPress={copyRecord}>{t.copy}</Button>
    <p className="workspace-record-status" role="status">{copied === true ? t.copied : copied === false ? t.copyManual : ''}</p>
    {copied === false && <Textarea aria-label={t.copy} lang={sourceLanguage} rows={3} readOnly value={value} />}
  </div>;
}

function SourceRecord({ found: { provision, attribution }, file, proof, destination, language, workspaceId }: {
  found: Found; file?: FileOption; proof: string | null; destination: string; language: Language; workspaceId: string;
}) {
  const t = copy[language];
  const heading = citationLabel(provision);
  const clipboard = `${heading}${provision.citation ? ` · ${provision.citation}` : ''}\n${provision.sourceUrl}`;
  return <article className="workspace-record-result" aria-labelledby="workspace-record-heading">
    <h2 id="workspace-record-heading" lang={provision.language}>{heading}</h2>
    <p className="workspace-record-meta">
      {t[provision.language]}{provision.citation && <> · <span lang={provision.language}>{provision.citation}</span></>}
      {provision.inForce ? <> · {t.inForce}</> : provision.status && <> · <span lang="en">{provision.status}</span></>}
    </p>
    {provision.excerpt && <p className="workspace-record-excerpt" lang={provision.language}>{provision.excerpt}</p>}
    <p className="workspace-record-meta" lang="en">{attribution}</p>
    <div className="workspace-record-actions">
      <a href={provision.sourceUrl} target="_blank" rel="noopener noreferrer">{t.official}<ExternalLink aria-hidden="true" size={14} /></a>
      <CopyCitation key={clipboard} value={clipboard} language={language} sourceLanguage={provision.language} />
      {file && (proof ? <SaveRecord key={proof} destination={destination} language={language} workspaceId={workspaceId} proof={proof} file={file} />
        : <p>{t.saveUnavailable}</p>)}
    </div>
  </article>;
}

function RecordsLookup({ loaderData, language }: { loaderData: Route.ComponentProps['loaderData']; language: Language }) {
  const { files, selectedFileId, workspaceId } = loaderData;
  const fetcher = useFetcher<WorkspaceSourceRecordsResponse>();
  const documentResult = useActionData<typeof action>();
  const result = fetcher.state === 'idle' ? fetcher.data ?? documentResult : undefined;
  const file = result && result.kind !== 'error' ? files.find(option => option.id === result.fileId) : undefined;
  const destination = localeHref(workspaceSourceRecordsHref(workspaceId), language);
  return <>
    <LookupForm fetcher={fetcher} destination={destination} language={language} files={files}
      selectedFileId={result?.kind === 'lookup' ? result.fileId : selectedFileId} />
    <LookupStatus result={result} language={language} />
    {result?.kind === 'lookup' && result.lookup.state === 'found' && <SourceRecord found={result.lookup} file={file}
      proof={result.evidenceProof} destination={destination} language={language} workspaceId={workspaceId} />}
    {result?.kind === 'save' && file && <SavedNotice file={file} language={language} workspaceId={workspaceId} />}
  </>;
}

export default function WorkspaceSourceRecords({ loaderData }: Route.ComponentProps) {
  const { workspaceId, canWritePolicy, lookupAvailable } = loaderData;
  const language = useAppLanguage();
  const t = copy[language];
  return <section className="workspace-surface" aria-labelledby="workspace-records-title">
    <header className="workspace-surface-header">
      <div>
        <h1 id="workspace-records-title">{t.title}</h1>
        <p className="workspace-surface-description">{t.description}</p>
      </div>
      <div className="workspace-record-companion">
        <Link to={localeHref(workspaceSourcesHref(workspaceId), language)}>{t.savedSources}</Link>
      </div>
    </header>
    {canWritePolicy && lookupAvailable ? <RecordsLookup key={workspaceId} loaderData={loaderData} language={language} />
      : <div className="workspace-record-gate"><p>{canWritePolicy ? t.gated : t.forbidden}</p></div>}
  </section>;
}
