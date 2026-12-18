import { useEffect, useRef, useState } from 'react';
import { useFetcher } from 'react-router';
import { readerCitation, readerContentLabels, readerContentLabelsFr, type ReaderCitationLabels, type ReaderRecord } from '../../../src/web/policy-reader';
import { Button } from '../components/ui/button';
import { FeedAttributionNotice } from './feed-attribution';

export type EditableFeedEvidenceActions = {
  action: string;
  /** Owning policy file when the action is submitted from the cross-file Feed. */
  fileId?: string;
  proof?: string;
  sourceKey?: string;
  canSave: boolean;
  canAdd: boolean;
  saved: boolean;
};

type EvidenceActionResponse = { state: string };

const evidenceActionCopy = {
  en: {
    save: 'Save to file', saving: 'Saving…', saved: 'Saved to file', alreadySaved: 'Already in file',
    add: 'Add to brief', adding: 'Adding…', added: 'Added to this brief',
    saveError: 'Couldn’t save this source. Nothing was added. Try again.',
    addError: 'Couldn’t add this source. Nothing was selected. Try again.',
  },
  fr: {
    save: 'Enregistrer dans le dossier', saving: 'Enregistrement…', saved: 'Enregistré dans le dossier',
    alreadySaved: 'Déjà dans le dossier', add: 'Ajouter à la note de breffage', adding: 'Ajout…',
    added: 'Ajouté à cette note', saveError: 'Impossible d’enregistrer cette source. Aucun élément n’a été ajouté. Réessayez.',
    addError: 'Impossible d’ajouter cette source. Aucun élément n’a été sélectionné. Réessayez.',
  },
} as const;

function saveFeedback(response: EvidenceActionResponse | undefined, wasSaved: boolean, language: 'en' | 'fr') {
  const copy = evidenceActionCopy[language];
  if (!response?.state) return wasSaved ? { text: copy.alreadySaved, error: false } : null;
  if (response.state === 'saved') return { text: copy.saved, error: false };
  if (response.state === 'already-saved') return { text: copy.alreadySaved, error: false };
  return { text: copy.saveError, error: true };
}

function addFeedback(response: EvidenceActionResponse | undefined, language: 'en' | 'fr') {
  if (!response?.state) return null;
  const copy = evidenceActionCopy[language];
  if (response.state === 'added' || response.state === 'already-added') return { text: copy.added, error: false };
  return { text: copy.addError, error: true };
}

export function PolicyFileEvidenceActions({ actions, language }: {
  actions: EditableFeedEvidenceActions; language: 'en' | 'fr';
}) {
  const t = evidenceActionCopy[language];
  const save = useFetcher<EvidenceActionResponse>();
  const add = useFetcher<EvidenceActionResponse>();
  const saving = save.state !== 'idle';
  const adding = add.state !== 'idle';
  const saveSucceeded = save.data?.state === 'saved' || save.data?.state === 'already-saved';
  const saveStatus = saveFeedback(save.data, actions.saved || saveSucceeded, language);
  const addStatus = addFeedback(add.data, language);
  const showSaveButton = actions.canSave && !actions.saved && !saveSucceeded && Boolean(actions.proof);
  return <div className="policy-evidence-actions feed-evidence-actions">
    {showSaveButton && <save.Form method="post" action={actions.action} onSubmit={event => { if (saving) event.preventDefault(); }}>
      <input type="hidden" name="intent" value="save-source-evidence" />
      {actions.fileId && <input type="hidden" name="fileId" value={actions.fileId} />}
      <input type="hidden" name="proof" value={actions.proof} />
      <Button type="submit" size="touch" variant="outline" pending={saving} pendingLabel={t.saving} aria-disabled={saving || undefined}>
        {t.save}
      </Button>
    </save.Form>}
    {saveStatus && (actions.canSave || save.data) && <p className="workspace-save-feedback" role={saveStatus.error ? 'alert' : 'status'}>
      {saveStatus.text}
    </p>}
    {actions.canAdd && actions.sourceKey && <add.Form method="post" action={actions.action} onSubmit={event => { if (adding) event.preventDefault(); }}>
      <input type="hidden" name="intent" value="add-source-to-brief" />
      {actions.fileId && <input type="hidden" name="fileId" value={actions.fileId} />}
      {actions.proof && <input type="hidden" name="proof" value={actions.proof} />}
      <input type="hidden" name="sourceKey" value={actions.sourceKey} />
      <Button type="submit" size="touch" variant="outline" pending={adding} pendingLabel={t.adding} aria-disabled={adding || undefined}>
        {t.add}
      </Button>
    </add.Form>}
    {addStatus && <p className="workspace-save-feedback" role={addStatus.error ? 'alert' : 'status'}>{addStatus.text}</p>}
  </div>;
}

export function readerCitationLabels(language: 'en' | 'fr'): ReaderCitationLabels {
  return language === 'fr' ? {
    source: 'Source', type: 'Type', language: 'Langue de la source', date: 'Date déclarée par la source',
    deadline: 'Échéance', officialSource: 'Source officielle', languages: { en: 'Anglais', fr: 'Français' },
  } : {
    source: 'Source', type: 'Type', language: 'Source language', date: 'Source-reported date',
    deadline: 'Deadline', officialSource: 'Official source', languages: { en: 'English', fr: 'French' },
  };
}

export function PolicyReaderSheet({ open, record, onClose, returnFocus, language, editableFeedActions, unavailable }: {
  open: boolean;
  record: ReaderRecord | null;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
  /** App/UI language: all reader chrome and controls follow this, not the source language. */
  language: 'en' | 'fr';
  /** Explicit state when a requested reader key is not in the loaded file rows. */
  unavailable?: { officialUrl?: string | null };
  /** Passed only by the editable file feed; read-only share readers omit it. */
  editableFeedActions?: EditableFeedEvidenceActions;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) setCopied('idle');
    if (open && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    wasOpen.current = open;
  }, [open]);

  const fr = language === 'fr';
  const labels = fr ? {
    close: 'Fermer', official: 'Source officielle', officialExternal: 'externe', related: 'Documents connexes',
    copy: 'Copier la référence', copied: 'Copié', copyFailed: 'Impossible de copier la référence. Sélectionnez le texte manuellement.', attribution: 'Droits et attribution',
    unavailableTitle: 'Lecteur indisponible',
    unavailableBody: 'Ce document ne fait pas partie de l’aperçu chargé du dossier. Il peut être hors de l’aperçu de 20 documents ou ne plus être disponible. Ouvrez la source officielle si elle est connue, ou revenez au fil.',
    back: 'Retour au fil',
  } : {
    close: 'Close', official: 'Official source', officialExternal: 'external', related: 'Related',
    copy: 'Copy citation', copied: 'Copied', copyFailed: 'Couldn’t copy the citation. Select the text manually.', attribution: 'Rights and attribution',
    unavailableTitle: 'Reader unavailable',
    unavailableBody: 'This record isn’t in the loaded preview for this file. It may be outside the 20-record preview or no longer available. Open the official source if it is known, or return to the feed.',
    back: 'Back to feed',
  };
  const citationLabels: ReaderCitationLabels = readerCitationLabels(language);
  function close() {
    dialogRef.current?.close();
  }

  function closed() {
    onClose();
    if (wasOpen.current) returnFocus?.focus({ preventScroll: true });
    wasOpen.current = false;
  }

  return <dialog ref={dialogRef} className="policy-reader-sheet" lang={language} aria-modal="true"
    aria-labelledby="policy-reader-title"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === dialogRef.current) close(); }}
    onClose={closed}>
    {record && <article className="policy-reader-panel">
      <header className="policy-reader-head">
        <div>
          <p className="policy-reader-caption">{record.caption}</p>
          <h2 id="policy-reader-title" lang={record.sourceLanguage}>{record.title}</h2>
          <p className="policy-reader-meta">{record.meta}</p>
        </div>
        <button ref={closeRef} type="button" className="policy-reader-close" onClick={close}>{labels.close}</button>
      </header>
      <p className="policy-reader-state">{record.notice ?? (fr ? readerContentLabelsFr[record.contentState] : readerContentLabels[record.contentState])}</p>
      {record.body ? <p className="policy-reader-body" lang={record.sourceLanguage}>{record.body}</p> : null}
      {record.attribution && <FeedAttributionNotice attribution={record.attribution}
        label={labels.attribution} sourceLanguage={record.sourceLanguage} />}
      {record.metadata.length > 0 && <dl className="policy-reader-metadata">
        {record.metadata.slice(0, 12).map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
      </dl>}
      {record.related.length > 0 && <section className="policy-reader-related" aria-labelledby="policy-reader-related">
        <h3 id="policy-reader-related">{labels.related}</h3>
        <ul>{record.related.slice(0, 3).map(link => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
      </section>}
      <footer className="policy-reader-actions">
        {editableFeedActions && <PolicyFileEvidenceActions key={editableFeedActions.sourceKey ?? record.recordKey}
          actions={editableFeedActions} language={language} />}
        {record.officialUrl && <button type="button" className="policy-reader-copy" onClick={async () => {
          try {
            await navigator.clipboard.writeText(readerCitation(record, citationLabels));
            setCopied('copied');
          } catch { setCopied('failed'); }
        }}>{copied === 'copied' ? labels.copied : labels.copy}</button>}
        {copied === 'copied' && <span className="sr-only" role="status">{labels.copied}</span>}
        {copied === 'failed' && <p className="policy-reader-copy-failed" role="alert">{labels.copyFailed}</p>}
        {record.primaryAction && <a className="policy-reader-primary" href={record.primaryAction.href}>{record.primaryAction.label}</a>}
        {record.officialUrl && <a className="policy-reader-official" href={record.officialUrl} target="_blank" rel="noopener noreferrer">{labels.official} ({labels.officialExternal})</a>}
      </footer>
    </article>}
    {!record && unavailable && <article className="policy-reader-panel">
      <header className="policy-reader-head">
        <div>
          <h2 id="policy-reader-title">{labels.unavailableTitle}</h2>
        </div>
        <button ref={closeRef} type="button" className="policy-reader-close" onClick={close}>{labels.close}</button>
      </header>
      <p className="policy-reader-state">{labels.unavailableBody}</p>
      <footer className="policy-reader-actions">
        {unavailable.officialUrl && <a className="policy-reader-official" href={unavailable.officialUrl} target="_blank" rel="noopener noreferrer">{labels.official} ({labels.officialExternal})</a>}
        <button type="button" className="policy-reader-copy" onClick={close}>{labels.back}</button>
      </footer>
    </article>}
  </dialog>;
}
