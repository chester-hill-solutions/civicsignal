import { Link } from 'react-router';
import type { previewPolicySetup } from '../../../src/web/policy-setup-preview';
import { setupCopy, type SetupLanguage } from './policy-setup-copy';
import { localeHref } from './root';
import { policyFileHref } from './workspace-paths';

type Preview = ReturnType<typeof previewPolicySetup>;

function EvidenceRows({ items, workspaceId, language }: { items: Preview['matches']; workspaceId: string; language: SetupLanguage }) {
  const t = setupCopy[language];
  const fields = { citation: t.citation, title: t.titleField, excerpt: t.excerpt };
  return <ul className="workspace-editorial-list">
    {items.map(item => <li className="workspace-editorial-row" key={JSON.stringify([item.kind, item.fileId, item.id, item.language])}>
      <a className="workspace-editorial-title" lang={item.language} href={item.sourceUrl}>{item.label}</a>
      <p className="muted">
        {t.matchedBy} <span lang={item.language}>“{item.matched.phrase}”</span> · {fields[item.matched.field]}
      </p>
      {item.excludedBy && <p className="muted">
        {t.excludedBy} <span lang={item.language}>“{item.excludedBy.phrase}”</span> · {fields[item.excludedBy.field]}
      </p>}
      <Link to={localeHref(policyFileHref(workspaceId, item.fileId), language)}>{item.fileTitle}</Link>
    </li>)}
  </ul>;
}

export function PolicySetupEvidence({ preview, workspaceId, language }: { preview: Preview | null; workspaceId: string; language: SetupLanguage }) {
  const t = setupCopy[language];
  const empty = preview && (preview.count === 0 ? t.previewEmpty
    : preview.excluded.length ? t.previewExcludedOnly : t.previewNoMatches);
  return <section className="policy-setup-evidence" aria-labelledby="policy-setup-evidence">
    <h2 id="policy-setup-evidence">{t.preview}</h2>
    <details className="policy-setup-note">
      <summary>{t.previewAbout}</summary>
      <p className="muted">{t.previewScope}</p>
      <p className="muted">{t.cost}</p>
    </details>
    {preview ? <>
      <p>{t.evidenceCount(preview.count)} {preview.capped && <span>{t.capped}</span>}</p>
      {preview.matches.length ? <section aria-labelledby="policy-setup-matches">
        <h3 id="policy-setup-matches">{t.matched(preview.matches.length)}</h3>
        <EvidenceRows items={preview.matches} workspaceId={workspaceId} language={language} />
      </section> : <p>{empty}</p>}
      {preview.excluded.length > 0 && <section aria-labelledby="policy-setup-excluded">
        <h3 id="policy-setup-excluded">{t.excluded(preview.excluded.length)}</h3>
        <EvidenceRows items={preview.excluded} workspaceId={workspaceId} language={language} />
      </section>}
    </> : <p>{t.previewNeedsTerms}</p>}
  </section>;
}
