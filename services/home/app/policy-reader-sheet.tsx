import { useEffect, useRef, useState } from 'react';
import { readerContentLabels, readerContentLabelsFr, type ReaderRecord } from '../../../src/web/policy-reader';

export function PolicyReaderSheet({ open, record, onClose, returnFocus }: {
  open: boolean;
  record: ReaderRecord | null;
  onClose: () => void;
  returnFocus?: HTMLElement | null;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) setCopied(false);
    if (open && !dialog.open) {
      dialog.showModal();
      closeRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    wasOpen.current = open;
  }, [open]);

  const fr = record?.language === 'fr';
  const labels = fr ? {
    close: 'Fermer', official: 'Source officielle', related: 'Documents connexes',
    copy: 'Copier la référence', copied: 'Copié',
  } : {
    close: 'Close', official: 'Official source', related: 'Related',
    copy: 'Copy citation', copied: 'Copied',
  };
  function close() {
    dialogRef.current?.close();
  }

  function closed() {
    onClose();
    if (wasOpen.current) {
      returnFocus?.focus({ preventScroll: true });
      returnFocus?.scrollIntoView({ block: 'center' });
    }
    wasOpen.current = false;
  }

  return <dialog ref={dialogRef} className="policy-reader-sheet" aria-labelledby="policy-reader-title"
    onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === dialogRef.current) close(); }}
    onClose={closed}>
    {record && <article className="policy-reader-panel">
      <header className="policy-reader-head">
        <div>
          <p className="policy-reader-caption">{record.caption}</p>
          <h2 id="policy-reader-title">{record.title}</h2>
          <p className="policy-reader-meta">{record.meta}</p>
        </div>
        <button ref={closeRef} type="button" className="policy-reader-close" onClick={close}>{labels.close}</button>
      </header>
      <p className="policy-reader-state">{record.notice ?? (fr ? readerContentLabelsFr[record.contentState] : readerContentLabels[record.contentState])}</p>
      {record.body ? <p className="policy-reader-body">{record.body}</p> : null}
      {record.metadata.length > 0 && <dl className="policy-reader-metadata">
        {record.metadata.slice(0, 12).map(row => <div key={row.label}><dt>{row.label}</dt><dd>{row.value}</dd></div>)}
      </dl>}
      {record.related.length > 0 && <section className="policy-reader-related" aria-labelledby="policy-reader-related">
        <h3 id="policy-reader-related">{labels.related}</h3>
        <ul>{record.related.slice(0, 3).map(link => <li key={link.href}><a href={link.href}>{link.label}</a></li>)}</ul>
      </section>}
      <footer className="policy-reader-actions">
        {record.officialUrl && <button type="button" className="policy-reader-copy" onClick={async () => {
          try {
            await navigator.clipboard.writeText(`${record.title}\n${record.officialUrl}`);
            setCopied(true);
          } catch { setCopied(false); }
        }}>{copied ? labels.copied : labels.copy}</button>}
        {record.primaryAction && <a className="policy-reader-primary" href={record.primaryAction.href}>{record.primaryAction.label}</a>}
        {record.officialUrl && <a className="policy-reader-official" href={record.officialUrl} target="_blank" rel="noopener noreferrer">{labels.official} ({fr ? 'externe' : 'external'})</a>}
      </footer>
    </article>}
  </dialog>;
}
