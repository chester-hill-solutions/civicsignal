import type { SavedPolicyEvidence } from '../../../src/web/policy-files.server';
import { Button } from '../components/ui/button';
import type { CitationFields } from './workspace-statute-lookup';

const copy = {
  en: { title: 'Saved evidence', empty: 'Save an official provision here for everyone with access to this file.',
    readEmpty: 'No sources have been saved to this file.', en: 'English source', fr: 'French source',
    savedBy: 'Saved by', former: 'Former user', excerpt: 'Read saved excerpt', cite: 'Use citation in note' },
  fr: { title: 'Sources enregistrées', empty: 'Enregistrez une disposition officielle ici pour la partager avec les personnes qui ont accès au dossier.',
    readEmpty: 'Aucune source n’a été enregistrée dans ce dossier.', en: 'Source en anglais', fr: 'Source en français',
    savedBy: 'Enregistré par', former: 'Ancien compte', excerpt: 'Lire l’extrait enregistré', cite: 'Insérer la référence dans la note' },
};

export function PolicyFileEvidence({ language, evidence, canFind, onCite }: {
  language: keyof typeof copy; evidence: readonly SavedPolicyEvidence[]; canFind: boolean;
  onCite?: (fields: CitationFields) => void;
}) {
  const t = copy[language];
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  return <section className="workspace-section" aria-labelledby="policy-evidence-title">
    <h2 id="policy-evidence-title">{t.title}</h2>
    {evidence.length ? <ul className="workspace-list policy-evidence">
      {evidence.map(source => <li key={JSON.stringify([source.sourceId, source.language])}>
        <div>
          <h3 lang={source.language}><a href={source.sourceUrl}>{source.citation}</a></h3>
          <p className="muted">{t[source.language]} · <span lang="en">{source.attribution}</span></p>
        </div>
        {source.excerpt && <details>
          <summary>{t.excerpt}</summary><p className="policy-note-body" lang={source.language}>{source.excerpt}</p>
        </details>}
        <div className="policy-evidence-meta">
          <p className="muted">{t.savedBy} {source.author ?? t.former} · <time dateTime={new Date(source.savedAt).toISOString()}>
            {date.format(source.savedAt)}</time></p>
          {onCite && <Button type="button" variant="outline" size="touch" onPress={() => onCite(source)}>{t.cite}</Button>}
        </div>
      </li>)}
    </ul> : <p className="policy-evidence-empty muted">{canFind ? t.empty : t.readEmpty}</p>}
  </section>;
}
