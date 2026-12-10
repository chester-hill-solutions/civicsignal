import type { ReactNode } from 'react';
import { useFetcher } from 'react-router';
import type { PolicyFileEvidence } from '../../../src/web/policy-files.server';
import { canFollowProvision } from '../../../src/web/policy-watch';
import { Button } from '../components/ui/button';
import type { CitationFields } from './workspace-statute-lookup';

export const copy = {
  en: { title: 'Saved sources', find: 'Find a federal provision', empty: 'Save an official provision here for everyone with access to this file.',
    readEmpty: 'No sources have been saved to this file.', en: 'English source', fr: 'French source',
    savedBy: 'Saved by', former: 'Former user', excerpt: 'Read saved excerpt', cite: 'Use citation in note',
    follow: 'Follow provision', unfollow: 'Unfollow provision', following: 'Following', adding: 'Following…', removing: 'Unfollowing…',
    followed: 'Following this provision.', unfollowed: 'Stopped following this provision.', followError: 'Couldn’t update this provision. Try again.',
    parlvu: 'ParlVu source', range: 'Time range',
    parlvuCaveat: 'Transcript may contain errors. It is not the official record.' },
  fr: { title: 'Sources enregistrées', find: 'Trouver une disposition fédérale', empty: 'Enregistrez une disposition officielle ici pour la partager avec les personnes qui ont accès au dossier.',
    readEmpty: 'Aucune source n’a été enregistrée dans ce dossier.', en: 'Source en anglais', fr: 'Source en français',
    savedBy: 'Enregistré par', former: 'Ancien compte', excerpt: 'Lire l’extrait enregistré', cite: 'Insérer la référence dans la note',
    follow: 'Suivre la disposition', unfollow: 'Cesser de suivre la disposition', following: 'Suivie', adding: 'Activation du suivi…', removing: 'Arrêt du suivi…',
    followed: 'Vous suivez cette disposition.', unfollowed: 'Le suivi de cette disposition a été arrêté.', followError: 'Impossible de modifier le suivi. Réessayez.',
    parlvu: 'Source ParlVu', range: 'Plage horaire',
    parlvuCaveat: 'La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.' },
};

export type FollowResponse = { state: 'followed' | 'unfollowed' | 'followError' };

function FollowControl({ source, destination, language }: {
  source: PolicyFileEvidence; destination: string; language: keyof typeof copy;
}) {
  const t = copy[language];
  const fetcher = useFetcher<FollowResponse>();
  const busy = fetcher.state !== 'idle';
  const intent = source.watchId ? 'unfollow' : 'follow';
  const pendingLabel = fetcher.formData?.get('intent') === 'unfollow' ? t.removing : t.adding;
  return <fetcher.Form method="post" action={destination} onSubmit={event => { if (busy) event.preventDefault(); }}>
    <input type="hidden" name="intent" value={intent} />
    {source.watchId ? <input type="hidden" name="watchId" value={source.watchId} /> : <>
      <input type="hidden" name="sourceId" value={source.sourceId} />
      <input type="hidden" name="language" value={source.language} />
    </>}
    <Button type="submit" size="touch" variant="outline" aria-disabled={busy || undefined}>
      {busy ? pendingLabel : t[intent]}
    </Button>
    {!busy && fetcher.data && <p className="workspace-save-feedback" role="status">{t[fetcher.data.state]}</p>}
  </fetcher.Form>;
}

export function PolicyFileEvidence({ language, evidence, canFind, onCite, destination, finder }: {
  language: keyof typeof copy; evidence: readonly PolicyFileEvidence[]; canFind: boolean; destination: string;
  onCite?: (fields: CitationFields) => void; finder?: ReactNode;
}) {
  const t = copy[language];
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  return <section className="workspace-section" aria-labelledby="policy-evidence-title">
    <h2 id="policy-evidence-title">{t.title}</h2>
    {evidence.length ? <ul className="workspace-list policy-evidence">
      {evidence.map(source => {
        const parlvu = source.corpusId === 'parlvu-hoc';
        return <li key={JSON.stringify([source.sourceId, source.language])}>
          <div>
            <h3 lang={source.language}><a href={source.sourceUrl} target="_blank" rel="noopener noreferrer">{source.citation}</a></h3>
            <p className="muted">
              {parlvu && <>{t.parlvu} · </>}
              {t[source.language]} · <span lang={parlvu ? source.language : 'en'}>{source.attribution}</span>
            </p>
            {parlvu && <p className="muted">{t.range}: <span>{source.section}</span></p>}
            {parlvu && <p className="muted">{t.parlvuCaveat}</p>}
          </div>
          {source.excerpt && <details>
            <summary>{t.excerpt}</summary><p className="policy-note-body" lang={source.language}>{source.excerpt}</p>
          </details>}
          <div className="policy-evidence-meta">
            <p className="muted">{t.savedBy} {source.author ?? t.former} · <time dateTime={new Date(source.savedAt).toISOString()}>
              {date.format(source.savedAt)}</time></p>
            {onCite && <div className="policy-evidence-actions">
              {canFollowProvision(source) && <FollowControl source={source} destination={destination} language={language} />}
              <Button type="button" variant="outline" size="touch" onPress={() => onCite(source)}>{t.cite}</Button>
            </div>}
            {!onCite && source.watchId && <span className="muted">{t.following}</span>}
          </div>
        </li>;
      })}
    </ul> : <p className="policy-evidence-empty muted">{canFind ? t.empty : t.readEmpty}</p>}
    {canFind && <details className="policy-evidence-finder" id="evidence-finder">
      <summary>{t.find}</summary>
      {finder}
    </details>}
  </section>;
}
