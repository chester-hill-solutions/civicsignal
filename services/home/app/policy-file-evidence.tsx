import type { ReactNode } from 'react';
import { useFetcher } from 'react-router';
import { policyBriefSourceKey, policyRevisionBasisLabel, type PolicyEvidenceReference } from '../../../src/web/policy-source-evidence';
import { canFollowProvision } from '../../../src/web/policy-watch';
import { Button } from '../components/ui/button';
import { copy as feedCopy } from './policy-file-feed-copy';
import type { CitationFields } from './workspace-statute-lookup';

type EvidenceItem = PolicyEvidenceReference & { watchId?: string | null; corpusId?: string | null };

export const copy = {
  en: {
    title: 'Evidence', find: 'Find a federal provision', empty: 'No evidence saved yet. Search for a federal provision or save a supported source from its feed row.',
    readEmpty: 'No evidence has been saved to this file.', en: 'English', fr: 'French',
    savedBy: 'Saved by', former: 'Former user', excerpt: 'Read saved excerpt', cite: 'Use citation in note',
    source: 'Source', type: 'Type', revision: 'Revision',
    statute: 'Federal legislation', committee: 'Committee record', hansard: 'House and Senate debate', gazette: 'Canada Gazette',
    consultation: 'Consultations', bill: feedCopy.en.bill.type,
    follow: 'Follow provision', unfollow: 'Unfollow provision', following: 'Following', adding: 'Following…', removing: 'Unfollowing…',
    followed: 'Following this provision.', unfollowed: 'Stopped following this provision.', followError: 'Couldn’t update this provision. Try again.',
    parlvu: 'ParlVu source', range: 'Time range',
    parlvuCaveat: 'Transcript may contain errors. It is not the official record.',
  },
  fr: {
    title: 'Preuves', find: 'Trouver une disposition fédérale', empty: 'Aucune preuve enregistrée. Recherchez une disposition fédérale ou enregistrez une source prise en charge depuis son fil.',
    readEmpty: 'Aucune preuve n’a été enregistrée dans ce dossier.', en: 'Anglais', fr: 'Français',
    savedBy: 'Enregistré par', former: 'Ancien compte', excerpt: 'Lire l’extrait enregistré', cite: 'Insérer la référence dans la note',
    source: 'Source', type: 'Type', revision: 'Révision',
    statute: 'Législation fédérale', committee: 'Document de comité', hansard: 'Débats de la Chambre et du Sénat', gazette: 'Gazette du Canada',
    consultation: 'Consultations', bill: feedCopy.fr.bill.type,
    follow: 'Suivre la disposition', unfollow: 'Cesser de suivre la disposition', following: 'Suivie', adding: 'Activation du suivi…', removing: 'Arrêt du suivi…',
    followed: 'Vous suivez cette disposition.', unfollowed: 'Le suivi de cette disposition a été arrêté.', followError: 'Impossible de modifier le suivi. Réessayez.',
    parlvu: 'Source ParlVu', range: 'Plage horaire',
    parlvuCaveat: 'La transcription peut contenir des erreurs. Elle ne constitue pas le compte rendu officiel.',
  },
};

export type FollowResponse = { state: 'followed' | 'unfollowed' | 'followError' };

function FollowControl({ source, destination, language }: {
  source: Pick<PolicyEvidenceReference, 'sourceId' | 'language'> & { watchId?: string | null };
  destination: string; language: keyof typeof copy;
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
  language: keyof typeof copy; evidence: readonly EvidenceItem[]; canFind: boolean; destination: string;
  onCite?: (fields: CitationFields) => void; finder?: ReactNode;
}) {
  const t = copy[language];
  const date = new Intl.DateTimeFormat(language === 'fr' ? 'fr-CA' : 'en-CA', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Toronto',
  });
  return <section id="policy-file-evidence" className="workspace-section" aria-labelledby="policy-evidence-title">
    <h2 id="policy-evidence-title">{t.title}</h2>
    {evidence.length ? <ul className="workspace-list policy-evidence">
      {evidence.map(source => {
        const isBill = source.source === 'bill';
        const parlvu = source.corpusId === 'parlvu-hoc';
        const sourceUrl = source.officialUrl || source.sourceUrl;
        const title = source.title || source.citation;
        const sourceType = t[source.source];
        const subtype = isBill ? null : source.kind || source.gazette?.kind || source.act || sourceType;
        const savedAt = typeof source.savedAt === 'number' && Number.isFinite(source.savedAt) ? source.savedAt : null;
        const sourceDate = source.sourceDate || source.gazette?.publicationDate;
        return <li key={policyBriefSourceKey(source)}>
          <div>
            <h3 lang={source.language}><a href={sourceUrl} target="_blank" rel="noopener noreferrer">{title}</a></h3>
            <p className="muted">{parlvu && <>{t.parlvu} · </>}{t.source}: {sourceType}{subtype && <> · {t.type}: {subtype}</>} · {t[source.language]}</p>
            <p className="muted">{t.revision}: <code>{source.revisionId}</code></p>
            <p className="muted">{policyRevisionBasisLabel(source.revisionBasis, language)}</p>
            {sourceDate && <p className="muted"><time dateTime={sourceDate}>{sourceDate}</time></p>}
            {parlvu && source.section && <p className="muted">{t.range}: <span>{source.section}</span></p>}
            {parlvu && <p className="muted">{t.parlvuCaveat}</p>}
            {isBill ? <p className="muted">{feedCopy[language].bill.attribution}</p>
              : source.attribution && <p className="muted" lang={parlvu || source.source === 'consultation' ? source.language : 'en'}>{source.attribution}</p>}
          </div>
          {!isBill && source.excerpt && <details>
            <summary>{t.excerpt}</summary><p className="policy-note-body" lang={source.language}>{source.excerpt}</p>
          </details>}
          <div className="policy-evidence-meta">
            {(source.author || savedAt !== null) && <p className="muted">{t.savedBy} {source.author ?? t.former}
              {savedAt !== null && <> · <time dateTime={new Date(savedAt).toISOString()}>{date.format(savedAt)}</time></>}</p>}
            {onCite && <div className="policy-evidence-actions">
              {source.source === 'statute' && canFollowProvision(source) &&
                <FollowControl source={source} destination={destination} language={language} />}
              <Button type="button" variant="outline" size="touch" onPress={() => onCite({ citation: source.citation, sourceUrl })}>
                {t.cite}
              </Button>
            </div>}
            {source.source === 'statute' && !onCite && source.watchId && <span className="muted">{t.following}</span>}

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
